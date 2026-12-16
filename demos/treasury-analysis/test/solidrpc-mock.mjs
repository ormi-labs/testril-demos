import {
  hashTypedData,
  recoverTypedDataAddress,
  sha256,
  stringToHex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { canonical } from "../src/solidrpc.mjs";

export const PAYER_KEY = "0x" + "5c3a9e17".repeat(8);
export const SALT = "0x" + "ab".repeat(32);
const caps = (
  await import("./solidrpc-capabilities.json", { with: { type: "json" } })
).default;
const DOMAIN = {
  name: "x402 Batch Settlement",
  version: "1",
  chainId: 8453,
  verifyingContract: "0x4020074e9dF2ce1deE5A9C1b5c3f541D02a10003",
};

export function channelIdFor(payer, salt = SALT) {
  const t = caps.selfPricing.acceptedTemplate;
  return hashTypedData({
    domain: DOMAIN,
    types: {
      ChannelConfig: [
        { name: "payer", type: "address" },
        { name: "payerAuthorizer", type: "address" },
        { name: "receiver", type: "address" },
        { name: "receiverAuthorizer", type: "address" },
        { name: "token", type: "address" },
        { name: "withdrawDelay", type: "uint40" },
        { name: "salt", type: "bytes32" },
      ],
    },
    primaryType: "ChannelConfig",
    message: {
      payer,
      payerAuthorizer: payer,
      receiver: t.payTo,
      receiverAuthorizer: t.extra.receiverAuthorizer,
      token: t.asset,
      withdrawDelay: t.extra.withdrawDelay,
      salt,
    },
  });
}

export function env(extra = {}) {
  return {
    SOLIDRPC_ORIGIN: "https://rpc.solidrpc.io",
    SOLIDRPC_PAYER_PRIVATE_KEY: PAYER_KEY,
    SOLIDRPC_CHANNEL_ID: channelIdFor(privateKeyToAccount(PAYER_KEY).address),
    SOLIDRPC_CHANNEL_SALT: SALT,
    SOLIDRPC_SPEND_CAP_ATOMS: "1000",
    RPC_PROXY_BASE_SEPOLIA_URL: "https://proxy.test/base-sepolia",
    RPC_PROXY_BASE_URL: "https://proxy.test/base",
    RPC_PROXY_ETHEREUM_URL: "https://proxy.test/ethereum",
    ...extra,
  };
}

// Scripted SolidRPC + proxy. paid: function(method) => {status, body} or result
export function peers({ paid = {}, proxy = {}, capsOverride } = {}) {
  const log = { solid: [], proxy: [], payments: [], quotes: [] };
  const payer = privateKeyToAccount(PAYER_KEY).address;
  const fetchFn = async (input, init = {}) => {
    const u = new URL(String(input));
    const body = init.body ? JSON.parse(init.body) : undefined;
    const json = (status, value, headers = {}) =>
      new Response(JSON.stringify(value), {
        status,
        headers: { "content-type": "application/json", ...headers },
      });
    if (u.hostname === "proxy.test") {
      log.proxy.push(body.method);
      const r = proxy[body.method];
      if (r instanceof Error) throw r;
      return json(200, {
        jsonrpc: "2.0",
        id: body.id,
        result: typeof r === "function" ? r(body) : r,
      });
    }
    if (u.pathname === "/x402/batch/capabilities") {
      log.solid.push("capabilities");
      return json(200, capsOverride ?? caps);
    }
    const chainId = Number(u.pathname.split("/").pop());
    const header = init.headers?.["payment-signature"];
    if (!header) {
      log.quotes.push(body.method);
      const accepted = {
        ...structuredClone(caps.selfPricing.acceptedTemplate),
        amount: "5",
      };
      delete accepted.extra.solidrpcPricing;
      accepted.extra.solidrpcQuote = "q";
      const hash = sha256(stringToHex(canonical({ chainId, body }))).slice(2);
      return json(402, {
        x402Version: 2,
        resource: { url: u.href, mimeType: "application/json" },
        accepts: [accepted],
        quote: {
          amountUnits: "5",
          items: [{ method: body.method, amount: "5" }],
          requestHash: hash,
          expiresAt: new Date(Date.now() + 120000).toISOString(),
        },
      });
    }
    const payment = JSON.parse(Buffer.from(header, "base64").toString("utf8"));
    const info = payment.extensions["solidrpc-parallel"].info;
    const signer = await recoverTypedDataAddress({
      domain: DOMAIN,
      types: {
        SolidRPCRequest: [
          { name: "channelId", type: "bytes32" },
          { name: "paymentId", type: "string" },
          { name: "requestHash", type: "bytes32" },
          { name: "requirementsHash", type: "bytes32" },
          { name: "maxClaimableAmount", type: "uint128" },
          { name: "expiresAt", type: "uint64" },
        ],
      },
      primaryType: "SolidRPCRequest",
      message: {
        channelId: payment.payload.voucher.channelId,
        paymentId: payment.extensions["payment-identifier"].info.id,
        requestHash: sha256(stringToHex(canonical({ chainId, body }))),
        requirementsHash: sha256(stringToHex(canonical(payment.accepted))),
        maxClaimableAmount: BigInt(payment.payload.voucher.maxClaimableAmount),
        expiresAt: BigInt(info.expiresAt),
      },
      signature: info.signature,
    });
    const voucherSigner = await recoverTypedDataAddress({
      domain: DOMAIN,
      types: {
        Voucher: [
          { name: "channelId", type: "bytes32" },
          { name: "maxClaimableAmount", type: "uint128" },
        ],
      },
      primaryType: "Voucher",
      message: {
        channelId: payment.payload.voucher.channelId,
        maxClaimableAmount: BigInt(payment.payload.voucher.maxClaimableAmount),
      },
      signature: payment.payload.voucher.signature,
    });
    log.payments.push({
      method: body.method,
      params: body.params,
      signerOk: signer === payer,
      voucherOk: voucherSigner === payer,
      amount: payment.accepted.amount,
      ceiling: payment.payload.voucher.maxClaimableAmount,
      version: payment.x402Version,
    });
    log.solid.push(body.method);
    const r = paid[body.method];
    if (r instanceof Error) throw r;
    if (r && typeof r === "object" && "status" in r)
      return json(r.status, r.body);
    const result = typeof r === "function" ? r(body) : r;
    if (result && typeof result === "object" && result.rpcError)
      return json(200, { jsonrpc: "2.0", id: body.id, error: result.rpcError });
    return json(200, { jsonrpc: "2.0", id: body.id, result });
  };
  return { fetchFn, log };
}

async function quoteResponse(u, init) {
  const body = JSON.parse(init.body);
  const chainId = Number(u.pathname.split("/").pop());
  const accepted = {
    ...structuredClone(caps.selfPricing.acceptedTemplate),
    amount: "5",
  };
  delete accepted.extra.solidrpcPricing;
  accepted.extra.solidrpcQuote = "q";
  const hash = sha256(stringToHex(canonical({ chainId, body }))).slice(2);
  return Response.json(
    {
      x402Version: 2,
      resource: { url: u.href, mimeType: "application/json" },
      accepts: [accepted],
      quote: {
        amountUnits: "5",
        items: [{ method: body.method, amount: "5" }],
        requestHash: hash,
        expiresAt: new Date(Date.now() + 120000).toISOString(),
      },
    },
    { status: 402 },
  );
}

async function checkPayment(u, init) {
  const body = JSON.parse(init.body);
  const chainId = Number(u.pathname.split("/").pop());
  const payment = JSON.parse(
    Buffer.from(
      new Headers(init.headers).get("payment-signature"),
      "base64",
    ).toString("utf8"),
  );
  const info = payment.extensions["solidrpc-parallel"].info;
  const signer = await recoverTypedDataAddress({
    domain: DOMAIN,
    types: {
      SolidRPCRequest: [
        { name: "channelId", type: "bytes32" },
        { name: "paymentId", type: "string" },
        { name: "requestHash", type: "bytes32" },
        { name: "requirementsHash", type: "bytes32" },
        { name: "maxClaimableAmount", type: "uint128" },
        { name: "expiresAt", type: "uint64" },
      ],
    },
    primaryType: "SolidRPCRequest",
    message: {
      channelId: payment.payload.voucher.channelId,
      paymentId: payment.extensions["payment-identifier"].info.id,
      requestHash: sha256(stringToHex(canonical({ chainId, body }))),
      requirementsHash: sha256(stringToHex(canonical(payment.accepted))),
      maxClaimableAmount: BigInt(payment.payload.voucher.maxClaimableAmount),
      expiresAt: BigInt(info.expiresAt),
    },
    signature: info.signature,
  });
  return { method: body.method, signerOk: signer === payer };
}

// Route a local JSON-RPC fixture through the SolidRPC paid lane, so existing
// chain fixtures keep answering while the transport signs x402 payments.
export function solidRpcGateway(localRpcUrl, { failSolidRpc = false } = {}) {
  const log = { paid: [], proxy: [], payments: [] };
  const fetchFn = async (input, init = {}) => {
    const u = new URL(String(input instanceof Request ? input.url : input));
    const headers = new Headers(init.headers);
    if (u.hostname === "rpc.solidrpc.io") {
      if (u.pathname === "/x402/batch/capabilities")
        return Response.json(capabilities);
      const paid = headers.has("payment-signature");
      if (failSolidRpc && paid) {
        log.paid.push("503");
        return Response.json({}, { status: 503 });
      }
      if (!paid) return quoteResponse(u, init);
      log.payments.push(await checkPayment(u, init));
      const body = JSON.parse(init.body);
      log.paid.push(body.method);
      return forward(localRpcUrl, init.body);
    }
    const body = JSON.parse(init.body);
    log.proxy.push(body.method);
    return forward(localRpcUrl, init.body);
  };
  return { fetchFn, log };
}

async function forward(url, body) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
  });
  return new Response(await response.text(), {
    status: response.status,
    headers: { "content-type": "application/json" },
  });
}

export function solidRpcTestEnv() {
  return {
    SOLIDRPC_ORIGIN: "https://rpc.solidrpc.io",
    SOLIDRPC_PAYER_PRIVATE_KEY: PAYER_KEY,
    SOLIDRPC_CHANNEL_ID: channelIdFor(privateKeyToAccount(PAYER_KEY).address),
    SOLIDRPC_CHANNEL_SALT: SALT,
    SOLIDRPC_SPEND_CAP_ATOMS: "1000000",
    RPC_PROXY_BASE_SEPOLIA_URL: "https://proxy.test/base-sepolia",
    RPC_PROXY_BASE_URL: "https://proxy.test/base",
    RPC_PROXY_ETHEREUM_URL: "https://proxy.test/ethereum",
  };
}
