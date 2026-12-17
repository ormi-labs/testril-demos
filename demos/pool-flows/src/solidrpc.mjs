// SolidRPC over x402 as the primary RPC, with the Ormi RPC proxy only as the
// fallback when a SolidRPC call fails. Mirrors Testril's Router
// (crates/adapters/alloy-adapter/src/solidrpc.rs, PR #457): every request goes to
// SolidRPC's paid lane first; the proxy answers only after SolidRPC failed, and
// every fallback writes one warning. Callers see one ordinary RPC transport.
import { custom, hashTypedData, sha256, stringToHex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const NETWORK = "eip155:8453";
const PAID_PATH = "/x402/batch";
const SETTLEMENT = "0x4020074e9dF2ce1deE5A9C1b5c3f541D02a10003";
const BASE_USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const REQUEST_TIMEOUT_MS = 30_000;
const CAPABILITIES_TTL_MS = 60_000;
const PUBLIC_RPC_HOSTS = new Set([
  "sepolia.base.org",
  "mainnet.base.org",
  "rpc.mevblocker.io",
  "cloudflare-eth.com",
  "eth.llamarpc.com",
  "1rpc.io",
  "rpc.ankr.com",
]);
const isPublicNode = (host) =>
  PUBLIC_RPC_HOSTS.has(host) ||
  host === "publicnode.com" ||
  host.endsWith(".publicnode.com");
const READ_LIMIT = 4 * 1024 * 1024;

const CHAINS = {
  1: "ETHEREUM",
  8453: "BASE",
  84532: "BASE_SEPOLIA",
};

export function proxySetting(chainId) {
  const chain = CHAINS[chainId];
  if (!chain)
    throw new Error(`No RPC proxy setting is defined for chain ${chainId}.`);
  return `RPC_PROXY_${chain}_URL`;
}

class SolidRpcFailure extends Error {
  constructor(kind, reason) {
    super(reason);
    this.kind = kind; // "outage" | "fallback" | "refused"
  }
}

const refused = (reason) => new SolidRpcFailure("refused", reason);
const outage = (reason) => new SolidRpcFailure("outage", reason);
const fallback = (reason) => new SolidRpcFailure("fallback", reason);

function required(env, name) {
  const value = env[name]?.trim();
  if (!value)
    throw new Error(
      `${name} is required. SolidRPC over x402 is the primary RPC and has no public default.`,
    );
  return value;
}

function httpsUrl(value, name) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${name} must be an https URL.`);
  }
  if (
    url.protocol !== "https:" &&
    url.hostname !== "127.0.0.1" &&
    url.hostname !== "localhost"
  )
    throw new Error(`${name} must be an https URL.`);
  if (/\/public(\/|$)/.test(url.pathname) || isPublicNode(url.hostname))
    throw new Error(`${name} must not use a public RPC endpoint.`);
  return url;
}

// ---------------------------------------------------------------- canonical JSON
function arrayIndex(key) {
  if (!/^(0|[1-9][0-9]*)$/.test(key)) return undefined;
  const n = Number(key);
  return n < 4294967295 ? n : undefined;
}

export function canonical(value) {
  if (Array.isArray(value))
    return `[${value.map((item) => canonical(item ?? null)).join(",")}]`;
  if (value && typeof value === "object") {
    const keys = Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort((a, b) => {
        const ia = arrayIndex(a),
          ib = arrayIndex(b);
        if (ia !== undefined && ib !== undefined) return ia - ib;
        if (ia !== undefined) return -1;
        if (ib !== undefined) return 1;
        return a < b ? -1 : a > b ? 1 : 0;
      });
    return `{${keys
      .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

const digest = (value) => sha256(stringToHex(canonical(value)));

// ---------------------------------------------------------------- channel
const DOMAIN = {
  name: "x402 Batch Settlement",
  version: "1",
  chainId: 8453,
  verifyingContract: SETTLEMENT,
};

const CHANNEL_TYPES = {
  ChannelConfig: [
    { name: "payer", type: "address" },
    { name: "payerAuthorizer", type: "address" },
    { name: "receiver", type: "address" },
    { name: "receiverAuthorizer", type: "address" },
    { name: "token", type: "address" },
    { name: "withdrawDelay", type: "uint40" },
    { name: "salt", type: "bytes32" },
  ],
};
const VOUCHER_TYPES = {
  Voucher: [
    { name: "channelId", type: "bytes32" },
    { name: "maxClaimableAmount", type: "uint128" },
  ],
};
const REQUEST_TYPES = {
  SolidRPCRequest: [
    { name: "channelId", type: "bytes32" },
    { name: "paymentId", type: "string" },
    { name: "requestHash", type: "bytes32" },
    { name: "requirementsHash", type: "bytes32" },
    { name: "maxClaimableAmount", type: "uint128" },
    { name: "expiresAt", type: "uint64" },
  ],
};

const lower = (value) =>
  typeof value === "string" ? value.toLowerCase() : value;

function channelFrom(template, payer, salt) {
  const extra = template?.extra ?? {};
  if (
    template?.scheme !== "batch-settlement" ||
    template?.network !== NETWORK ||
    template?.maxTimeoutSeconds !== 180 ||
    extra.assetTransferMethod !== "eip3009" ||
    extra.voucherManager !== "server" ||
    lower(template?.asset) !== BASE_USDC ||
    extra.solidrpcPricing !== "self" ||
    typeof extra.solidrpcPriceVersion !== "string" ||
    typeof extra.solidrpcTermsRevision !== "string" ||
    template.amount !== undefined ||
    extra.solidrpcQuote !== undefined ||
    !/^0x[0-9a-fA-F]{40}$/.test(template?.payTo ?? "") ||
    !/^0x[0-9a-fA-F]{40}$/.test(extra.receiverAuthorizer ?? "") ||
    !Number.isSafeInteger(extra.withdrawDelay) ||
    extra.withdrawDelay >= 2 ** 40
  )
    return undefined;
  return {
    payer,
    payerAuthorizer: payer,
    receiver: template.payTo,
    receiverAuthorizer: extra.receiverAuthorizer,
    token: template.asset,
    withdrawDelay: extra.withdrawDelay,
    salt,
  };
}

function channelId(channel) {
  return hashTypedData({
    domain: DOMAIN,
    types: CHANNEL_TYPES,
    primaryType: "ChannelConfig",
    message: {
      ...channel,
      withdrawDelay: channel.withdrawDelay,
    },
  });
}

function channelJson(channel) {
  return {
    payer: channel.payer.toLowerCase(),
    payerAuthorizer: channel.payerAuthorizer.toLowerCase(),
    receiver: channel.receiver.toLowerCase(),
    receiverAuthorizer: channel.receiverAuthorizer.toLowerCase(),
    token: channel.token.toLowerCase(),
    withdrawDelay: channel.withdrawDelay,
    salt: channel.salt.toLowerCase(),
  };
}

function matchesChannel(accepted, channel) {
  const extra = accepted?.extra ?? {};
  return (
    accepted?.scheme === "batch-settlement" &&
    accepted?.network === NETWORK &&
    accepted?.maxTimeoutSeconds === 180 &&
    extra.assetTransferMethod === "eip3009" &&
    extra.voucherManager === "server" &&
    lower(accepted?.asset) === BASE_USDC &&
    lower(accepted?.payTo) === lower(channel.receiver) &&
    lower(extra.receiverAuthorizer) === lower(channel.receiverAuthorizer) &&
    extra.withdrawDelay === channel.withdrawDelay
  );
}

// ---------------------------------------------------------------- pricing
const quantity = (value) =>
  typeof value === "string" && /^0x[0-9a-fA-F]+$/.test(value)
    ? Number(BigInt(value))
    : undefined;

function historical(tag) {
  return quantity(tag) !== undefined || (tag && typeof tag === "object")
    ? 1
    : 0;
}

function selfPrice(caps, chainId, method, params) {
  const tariff = caps.selfPricing;
  const fixed = tariff?.fixed;
  if (!fixed) return undefined;
  params = Array.isArray(params) ? params : [];
  let atoms;
  switch (method) {
    case "eth_chainId":
    case "eth_blockNumber":
    case "net_version":
    case "eth_gasPrice":
    case "eth_maxPriorityFeePerGas":
    case "eth_estimateGas":
    case "eth_feeHistory":
    case "eth_getProof":
      atoms = fixed.standard;
      break;
    case "eth_getBalance":
    case "eth_getTransactionCount":
      atoms =
        fixed.currentState + historical(params[1]) * fixed.historicalStateExtra;
      break;
    case "eth_getStorageAt":
      atoms =
        fixed.currentState + historical(params[2]) * fixed.historicalStateExtra;
      break;
    case "eth_getCode":
      atoms =
        fixed.currentCode + historical(params[1]) * fixed.historicalStateExtra;
      break;
    case "eth_getBlockByNumber":
    case "eth_getBlockByHash":
      atoms = fixed.blockHashes;
      break;
    case "eth_getTransactionReceipt":
    case "eth_getBlockReceipts":
      atoms = fixed.receipt;
      break;
    case "eth_getTransactionByHash":
      atoms = fixed.signedTransaction;
      break;
    case "eth_call": {
      const network = caps.networks?.find((n) => n.chainId === chainId);
      const limits = network?.ethCallGas;
      const call = tariff.eth_call;
      if (!limits || !call) return undefined;
      const gas =
        params[0]?.gas === undefined ? limits.default : quantity(params[0].gas);
      if (gas === undefined) return undefined;
      const tier = call.tiers?.find((t) => gas <= t.upToGas);
      if (!tier) return undefined;
      const tag = params[1];
      const old =
        quantity(tag) !== undefined ||
        (tag && typeof tag === "object") ||
        tag === "earliest";
      atoms = tier.amount + (old ? call.historicalExtra : 0);
      break;
    }
    default:
      return undefined; // broadcasts, logs and batches are quoted by SolidRPC
  }
  if (!Number.isSafeInteger(atoms) || atoms <= 0) return undefined;
  return {
    accepted: {
      ...structuredClone(tariff.acceptedTemplate),
      amount: String(atoms),
    },
    atoms,
  };
}

function quoted(body, url, frame, hash, channel, now) {
  const accepts = body?.accepts;
  if (!Array.isArray(accepts) || accepts.length !== 1) return undefined;
  const [accepted] = accepts;
  const quote = body.quote ?? {};
  const calls = Array.isArray(frame) ? frame : [frame];
  const items = Array.isArray(quote.items) ? quote.items : [];
  const atoms = Number(accepted?.amount);
  const expires = Date.parse(quote.expiresAt);
  const sum = items.reduce((total, item) => total + Number(item.amount), 0);
  if (
    body.x402Version !== 2 ||
    body.resource?.url !== url ||
    !matchesChannel(accepted, channel) ||
    typeof accepted.extra?.solidrpcQuote !== "string" ||
    !accepted.extra.solidrpcQuote ||
    quote.amountUnits !== accepted.amount ||
    !Number.isSafeInteger(atoms) ||
    atoms <= 0 ||
    items.length !== calls.length ||
    !items.every((item, i) => item.method === calls[i].method) ||
    sum !== atoms ||
    quote.requestHash !== hash.slice(2) ||
    !(expires > now) ||
    expires - now > 180_000
  )
    return undefined;
  return { accepted, atoms, expires };
}

// ---------------------------------------------------------------- wire
const BLOCK_TAG_INDEX = {
  eth_getBlockByNumber: 0,
  eth_getBlockReceipts: 0,
  eth_call: 1,
  eth_estimateGas: 1,
  eth_getBalance: 1,
  eth_getCode: 1,
  eth_getTransactionCount: 1,
  eth_feeHistory: 1,
  eth_getStorageAt: 2,
  eth_getProof: 2,
};

// SolidRPC prices an eth_call without gas at the network default; the calls it
// still caps get the lane's gas limit filled in, as Testril does.
function frameFor(method, params, caps) {
  const frame = {
    jsonrpc: "2.0",
    id: 1,
    method,
    params: structuredClone(params ?? []),
  };
  const tx = frame.params[0];
  if (
    ["eth_call", "eth_estimateGas"].includes(method) &&
    tx &&
    typeof tx === "object"
  ) {
    if (tx.input !== undefined) {
      if (tx.data !== undefined && tx.data !== tx.input)
        throw refused("conflicting calldata fields");
      tx.data = tx.input;
      delete tx.input;
    }
    if (
      method === "eth_estimateGas" &&
      tx.gas === undefined &&
      caps?.limits?.gas
    )
      tx.gas = `0x${caps.limits.gas.toString(16)}`;
  }
  return frame;
}

function usesPendingTag(frame) {
  const index = BLOCK_TAG_INDEX[frame.method];
  if (index === undefined) return false;
  const tag = frame.params[index];
  return tag === "pending" || tag?.blockNumber === "pending";
}

function admit(caps, chainId, frame) {
  const network = caps.networks?.find((n) => n.chainId === chainId);
  if (!network) throw fallback("chain unavailable on the paid lane");
  if (!network.methods?.includes(frame.method))
    throw fallback("method unavailable on the paid lane");
  if (frame.method === "eth_call" && network.ethCallGas) {
    const gas = quantity(frame.params[0]?.gas);
    if (gas !== undefined && gas > network.ethCallGas.max)
      throw refused("gas exceeds the SolidRPC eth_call limit");
  }
  if (
    frame.method === "eth_estimateGas" &&
    quantity(frame.params[0]?.gas) > caps.limits?.gas
  )
    throw fallback("requested gas exceeds the SolidRPC gas limit");
  if (usesPendingTag(frame))
    throw fallback("the pending block tag is unavailable on the paid lane");
}

// ---------------------------------------------------------------- transport
async function readJson(response) {
  const text = await response.text();
  if (text.length > READ_LIMIT)
    throw outage("SolidRPC response exceeds the paid lane byte limit");
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const peerCode = (body) => body?.code ?? body?.error?.code;

function isEnvelope(body, id) {
  return (
    body &&
    body.jsonrpc === "2.0" &&
    body.id === id &&
    (("result" in body && !("error" in body)) ||
      (body.error &&
        Number.isInteger(body.error.code) &&
        typeof body.error.message === "string"))
  );
}

export function solidRpcConfig(env, chainId) {
  const origin = httpsUrl(required(env, "SOLIDRPC_ORIGIN"), "SOLIDRPC_ORIGIN");
  if (
    origin.pathname !== "/" ||
    origin.search ||
    origin.username ||
    origin.password
  )
    throw new Error("SOLIDRPC_ORIGIN must be an origin without a path.");
  if (origin.protocol === "https:" && origin.hostname !== "rpc.solidrpc.io")
    throw new Error("SOLIDRPC_ORIGIN must be the SolidRPC origin.");
  const key = required(env, "SOLIDRPC_PAYER_PRIVATE_KEY");
  if (!/^0x[0-9a-fA-F]{64}$/.test(key))
    throw new Error("SOLIDRPC_PAYER_PRIVATE_KEY must be a 32-byte hex key.");
  const channel = required(env, "SOLIDRPC_CHANNEL_ID");
  const salt = required(env, "SOLIDRPC_CHANNEL_SALT");
  for (const [name, value] of [
    ["SOLIDRPC_CHANNEL_ID", channel],
    ["SOLIDRPC_CHANNEL_SALT", salt],
  ])
    if (!/^0x[0-9a-fA-F]{64}$/.test(value))
      throw new Error(`${name} must be 32-byte hex.`);
  const capText = required(env, "SOLIDRPC_SPEND_CAP_ATOMS");
  if (!/^[1-9][0-9]*$/.test(capText))
    throw new Error("SOLIDRPC_SPEND_CAP_ATOMS must be a positive integer.");
  const proxyName = proxySetting(chainId);
  const proxy = httpsUrl(required(env, proxyName), proxyName);
  return {
    origin: origin.origin,
    key,
    channelId: channel.toLowerCase(),
    salt: salt.toLowerCase(),
    cap: BigInt(capText),
    proxy: proxy.href,
    chainId,
  };
}

// One payer per configuration, shared by every chain client in this process.
const payers = new Map();

const fetchIds = new WeakMap();
let nextFetchId = 0;

function payerFor(config, fetchFn) {
  if (!fetchIds.has(fetchFn)) fetchIds.set(fetchFn, ++nextFetchId);
  const id = `${config.origin}|${config.channelId}|${config.cap}|${fetchIds.get(fetchFn)}`;
  if (!payers.has(id)) payers.set(id, createPayer(config, fetchFn));
  return payers.get(id);
}

function createPayer(config, fetchFn) {
  const account = privateKeyToAccount(config.key);
  const state = {
    caps: undefined,
    capsAt: 0,
    channel: undefined,
    voucher: undefined,
    halted: undefined,
    reserved: 0n,
    spent: 0n,
  };
  const url = (route) => `${config.origin}${PAID_PATH}/${route}`;

  async function capabilities(send) {
    if (state.caps && Date.now() - state.capsAt < CAPABILITIES_TTL_MS)
      return state.caps;
    let response, caps;
    try {
      ({ response, body: caps } = await send(
        url("capabilities"),
        { method: "GET" },
        (response) => response.ok,
      ));
    } catch (error) {
      if (error instanceof SolidRpcFailure) throw error;
      throw outage("could not contact SolidRPC for capabilities");
    }
    if (!response.ok)
      throw response.status >= 500 || response.status === 429
        ? outage("SolidRPC capabilities unavailable")
        : refused("SolidRPC refused capabilities");
    const channel =
      caps &&
      channelFrom(
        caps.selfPricing?.acceptedTemplate,
        account.address,
        config.salt,
      );
    if (
      !channel ||
      caps.enabled !== true ||
      caps.scheme !== "batch-settlement" ||
      caps.paymentNetwork !== NETWORK ||
      caps.parallelPayments?.extension !== "solidrpc-parallel" ||
      !(caps.parallelPayments?.authorizationLifetimeMs > 0) ||
      channelId(channel).toLowerCase() !== config.channelId
    )
      throw refused("channel does not match live capabilities");
    state.channel = channel;
    state.caps = caps;
    state.capsAt = Date.now();
    return caps;
  }

  async function quote(send, call) {
    let response, body;
    try {
      ({ response, body } = await post(send, call));
    } catch (error) {
      if (error instanceof SolidRpcFailure) throw error;
      throw outage("could not contact SolidRPC for an RPC quote");
    }
    if (response.status !== 402) {
      if (response.status >= 500 || response.status === 429)
        throw outage("SolidRPC did not provide a payable RPC quote");
      throw refused("SolidRPC did not provide a payable RPC quote");
    }
    const offer = quoted(
      body,
      call.url,
      call.frame,
      call.hash,
      state.channel,
      Date.now(),
    );
    if (!offer) throw refused("invalid RPC quote");
    return offer;
  }

  function post(send, call, header) {
    const headers = { "content-type": "application/json" };
    if (header) headers["payment-signature"] = header;
    return send(
      call.url,
      { method: "POST", headers, body: call.body },
      header ? undefined : (response) => response.status === 402,
    );
  }

  async function payment(call, offer, id, expires) {
    const ceiling = config.cap;
    const signature = await account.signTypedData({
      domain: DOMAIN,
      types: REQUEST_TYPES,
      primaryType: "SolidRPCRequest",
      message: {
        channelId: config.channelId,
        paymentId: id,
        requestHash: call.hash,
        requirementsHash: digest(offer.accepted),
        maxClaimableAmount: ceiling,
        expiresAt: BigInt(expires),
      },
    });
    state.voucher ??= (async () => ({
      type: "voucher",
      channelConfig: channelJson(state.channel),
      voucher: {
        channelId: config.channelId,
        maxClaimableAmount: ceiling.toString(),
        signature: await account.signTypedData({
          domain: DOMAIN,
          types: VOUCHER_TYPES,
          primaryType: "Voucher",
          message: { channelId: config.channelId, maxClaimableAmount: ceiling },
        }),
      },
    }))();
    const payload = await state.voucher;
    const value = {
      x402Version: 2,
      resource: { url: call.url, mimeType: "application/json" },
      accepted: offer.accepted,
      payload,
      extensions: {
        "payment-identifier": { info: { id } },
        "solidrpc-parallel": { info: { expiresAt: expires, signature } },
      },
    };
    return btoa(
      String.fromCharCode(...new TextEncoder().encode(JSON.stringify(value))),
    );
  }

  async function pay(send, call, caps, offer) {
    const now = Date.now();
    const lifetime =
      Math.min(caps.parallelPayments.authorizationLifetimeMs, 180_000) - 5_000;
    const expires = Math.min(offer.expires ?? Infinity, now + lifetime);
    if (expires <= now) throw refused("RPC quote expired");
    const price = BigInt(offer.atoms);
    if (state.spent + state.reserved + price > config.cap)
      throw fallback("spend cap exhausted");
    state.reserved += price;
    let charged = false;
    let timedOut = false;
    try {
      const id = crypto.randomUUID();
      const header = await payment(call, offer, id, expires);
      let receipt;
      let ambiguous = false;
      let failure = refused("paid result unresolved");
      for (let attempt = 0; attempt < 3; attempt++) {
        if (!receipt && Date.now() >= expires) break;
        let response, body;
        try {
          ({ response, body } = receipt
            ? await send(receipt, {
                method: "GET",
                headers: { "payment-signature": header },
              })
            : await post(send, call, header));
        } catch (error) {
          if (error.name === "TimeoutError") {
            timedOut = true;
            failure = outage("SolidRPC request timed out");
            // A timed-out POST may have settled. Only retry a known receipt.
            if (!receipt) break;
          } else {
            failure =
              error instanceof SolidRpcFailure
                ? error
                : outage("SolidRPC transport failed");
          }
          ambiguous = true;
          continue;
        }
        const status = response.status;
        failure =
          status >= 500 || status === 429
            ? outage("SolidRPC did not deliver the paid result")
            : refused("SolidRPC did not deliver the paid result");
        if (status >= 500 || status === 202) ambiguous = true;
        if (body === undefined) {
          if (status === 200) failure = outage("invalid SolidRPC response");
          ambiguous = true;
          continue;
        }
        const code = peerCode(body);
        if (status === 200 && isEnvelope(body, call.frame.id)) {
          charged = true;
          return body;
        }
        if (status === 202) {
          if (
            body.charged === true &&
            body.status === "COMPLETED" &&
            typeof body.receiptId === "string"
          )
            charged = true;
          const next =
            typeof body.receiptId === "string" &&
            body.receiptUrl === url(`receipts/${body.receiptId}`)
              ? body.receiptUrl
              : undefined;
          if (next) receipt = next;
          else if (charged) break;
          const wait = Number(response.headers.get("retry-after"));
          if (wait > 0 && wait <= 5)
            await new Promise((r) => setTimeout(r, wait * 1000));
          continue;
        }
        if (charged) {
          if (status >= 500) continue;
          break;
        }
        if (
          status === 402 &&
          ["price_mismatch", "price_version_mismatch"].includes(code) &&
          !ambiguous
        )
          return { correction: body };
        const notAdmitted =
          (status === 402 && code === "channel_funding_required") ||
          (status === 429 &&
            ["channel_concurrency_limit", "wallet_concurrency_limit"].includes(
              code,
            )) ||
          (status === 403 && code === "wallet_refused") ||
          status === 409;
        if (notAdmitted) {
          if (status === 403 || status === 409)
            state.halted = "SolidRPC refused payment";
          if (status === 402 && code === "channel_funding_required")
            throw fallback("SolidRPC channel funding required");
          if (status === 429) throw outage(`SolidRPC ${code}`);
          throw failure;
        }
        if (status < 500) {
          if (status === 200)
            failure = outage("invalid SolidRPC response envelope");
          break;
        }
      }
      throw failure;
    } finally {
      state.reserved -= price;
      // Keep unresolved timeouts within the payer's spend cap.
      if (charged || timedOut) state.spent += price;
    }
  }

  return {
    state,
    async request(chainId, method, params, timeoutMs) {
      if (state.halted) throw refused(state.halted);
      async function send(input, init, shouldRead = () => true) {
        const signal = AbortSignal.timeout(timeoutMs);
        try {
          const response = await fetchFn(input, {
            redirect: "error",
            ...init,
            signal,
          });
          if (!shouldRead(response)) {
            void response.body?.cancel().catch(() => {});
            return { response };
          }
          return { response, body: await readJson(response) };
        } catch (error) {
          signal.throwIfAborted();
          throw error;
        }
      }
      const caps = await capabilities(send);
      const frame = frameFor(method, params, caps);
      admit(caps, chainId, frame);
      const endpoint = url(`evm/${chainId}`);
      const call = {
        url: endpoint,
        frame,
        body: JSON.stringify(frame),
        hash: digest({ chainId, body: frame }),
      };
      let offer =
        selfPrice(caps, chainId, method, frame.params) ??
        (await quote(send, call));
      for (const corrected of [false, true]) {
        const result = await pay(send, call, caps, offer);
        if (!result.correction) return result;
        if (corrected) throw refused("second price correction");
        offer = quoted(
          result.correction,
          endpoint,
          frame,
          call.hash,
          state.channel,
          Date.now(),
        );
        if (!offer) throw refused("invalid corrected price");
        state.capsAt = 0;
      }
      throw refused("price could not be resolved");
    },
  };
}

async function proxyRequest(config, fetchFn, method, params, timeoutMs) {
  const response = await fetchFn(config.proxy, {
    method: "POST",
    signal: AbortSignal.timeout(timeoutMs),
    redirect: "error",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method,
      params: params ?? [],
    }),
  });
  const body = await response.json();
  if (body?.error) {
    const error = new Error(body.error.message ?? "RPC error");
    error.code = body.error.code;
    error.data = body.error.data;
    throw error;
  }
  if (!response.ok)
    throw new Error(`RPC proxy answered HTTP ${response.status}`);
  return body.result;
}

/**
 * A viem transport: SolidRPC x402 first, the Ormi RPC proxy only after a
 * SolidRPC failure, with a warning on every fallback.
 */
export function solidRpcTransport(
  env,
  chainId,
  { fetchFn = fetch, warn = console.warn, timeoutMs = REQUEST_TIMEOUT_MS } = {},
) {
  const config = solidRpcConfig(env, chainId);
  const payer = payerFor(config, fetchFn);
  return custom(
    {
      async request({ method, params }) {
        let failure;
        try {
          const answer = await payer.request(
            chainId,
            method,
            params,
            timeoutMs,
          );
          if (answer.error) {
            // A completed chain error (revert, nonce too low) is the node's answer.
            const error = new Error(answer.error.message);
            error.code = answer.error.code;
            error.data = answer.error.data;
            if (
              answer.error.code === -32005 &&
              answer.error.message === "capacity exceeded, retry later"
            )
              failure = outage("SolidRPC gateway capacity");
            else throw error;
          } else return answer.result;
        } catch (error) {
          if (!(error instanceof SolidRpcFailure)) throw error;
          failure = error;
        }
        if (failure.kind === "refused") throw failure;
        warn(
          JSON.stringify({
            warning: "SolidRPC fell back to rpc",
            chainId,
            method,
            reason: failure.message,
          }),
        );
        return proxyRequest(config, fetchFn, method, params, timeoutMs);
      },
    },
    { retryCount: 0 },
  );
}
