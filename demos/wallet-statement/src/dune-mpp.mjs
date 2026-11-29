import { createClient, custom, decodeFunctionData } from "viem";
import { tempo } from "viem/chains";
import { SessionLegacy } from "mppx/tempo";
import { maxRows, scope, validateRows } from "../public/model.js";
import { describeFailure, failure } from "./errors.mjs";

export const tempoChainId = 4217;
export const duneOrigin = "https://api.dune.com";
export const duneExecuteUrl = `${duneOrigin}/api/v1/sql/execute`;
// Live Dune MPP is switched off: Dune's payment endpoint returns an internal error.
// The client remains in the tree for tests and for a later trial once Dune is fixed.
export const duneMppLive = false;
export const spendCap = "15";
export const spendCapAtoms = 15_000_000n;
// Dune's live challenge is a contract-escrow session with no sessionProtocol v2.
// mppx 0.12 is the last release whose legacy client accepts that challenge.
export const approvedPayment = Object.freeze({
  chainId: tempoChainId,
  currency: "0x20c000000000000000000000b9537d11c60e8b50",
  escrow: "0x33b901018174DDabE4841042ab76ba85D4e24f25",
  recipient: "0xb25d77c967d412bbc10891c5254f4e56bb056f3d",
  decimals: 6,
  method: "tempo",
  intent: "session",
});

const { escrowAbi, getOnChainChannel } = SessionLegacy.Session.Chain;
const { computeId } = SessionLegacy.Session.Channel;
const { sessionManager } = SessionLegacy.Client;
const completed = "QUERY_STATE_COMPLETED";
const pendingStates = new Set([
  "QUERY_STATE_PENDING",
  "QUERY_STATE_EXECUTING",
  "QUERY_STATE_RUNNING",
  "QUERY_STATE_QUEUED",
]);
const approveAbi = [
  {
    type: "function",
    name: "approve",
    stateMutability: "nonpayable",
    inputs: [
      { name: "spender", type: "address" },
      { name: "amount", type: "uint256" },
    ],
    outputs: [{ name: "", type: "bool" }],
  },
];

function duneFailure(operation, code = "PROVIDER_UNAVAILABLE") {
  return failure(code, { provider: "dune", operation });
}

function rawAtoms(value) {
  if (typeof value !== "string" || !/^(0|[1-9]\d*)$/.test(value)) return null;
  return BigInt(value);
}

function lower(value) {
  return typeof value === "string" ? value.toLowerCase() : "";
}

function sameAddress(left, right) {
  return /^0x[0-9a-f]{40}$/.test(lower(left)) && lower(left) === lower(right);
}

function sameHex(left, right) {
  return /^0x[0-9a-f]{64}$/.test(lower(left)) && lower(left) === lower(right);
}

export function depositAtoms(value) {
  if (typeof value !== "string" || !/^\d+(\.\d+)?$/.test(value))
    throw failure("LIMIT_EXCEEDED");
  const [whole, fraction = ""] = value.split(".");
  if (fraction.length > 6 || whole.length > 8) throw failure("LIMIT_EXCEEDED");
  const amount =
    BigInt(whole) * 1_000_000n + BigInt(fraction.padEnd(6, "0") || "0");
  if (amount <= 0n || amount > spendCapAtoms) throw failure("LIMIT_EXCEEDED");
  return amount;
}

export function poolTransferSql(report = scope("day")) {
  const wallet = report.wallet?.toLowerCase();
  const token = report.token?.toLowerCase();
  const from = report.from_time?.replace("T", " ").replace(/Z$/, "");
  const to = report.to_time?.replace("T", " ").replace(/Z$/, "");
  if (
    !/^0x[0-9a-f]{40}$/.test(wallet ?? "") ||
    !/^0x[0-9a-f]{40}$/.test(token ?? "") ||
    !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(from ?? "") ||
    !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(to ?? "")
  )
    throw failure("INVALID_REQUEST");
  return [
    "SELECT evt_tx_hash AS tx,",
    '"from" AS from_address,',
    '"to" AS to_address,',
    "CAST(value AS VARCHAR) AS value,",
    "evt_block_number AS block",
    "FROM erc20_ethereum.evt_transfer",
    `WHERE contract_address = ${token}`,
    `AND evt_block_time >= TIMESTAMP '${from}'`,
    `AND evt_block_time < TIMESTAMP '${to}'`,
    `AND ("from" = ${wallet} OR "to" = ${wallet})`,
  ].join("\n");
}

function hex(value, bytes) {
  const text = typeof value === "string" ? value.toLowerCase() : "";
  const body = text.startsWith("\\x")
    ? text.slice(2)
    : text.startsWith("0x")
      ? text.slice(2)
      : text;
  if (!/^[0-9a-f]+$/.test(body) || body.length !== bytes * 2) return null;
  return `0x${body}`;
}

function blockNumber(value, report) {
  const block =
    typeof value === "number"
      ? value
      : typeof value === "string" && /^(0|[1-9]\d*)$/.test(value)
        ? Number(value)
        : Number.NaN;
  if (
    !Number.isSafeInteger(block) ||
    block < report.from_block ||
    block >= report.to_block
  )
    return null;
  return block;
}

export function normalizeDuneRows(page, report) {
  const list = page?.result?.rows;
  if (!Array.isArray(list))
    throw duneFailure("results", "PROVIDER_INVALID_RESPONSE");
  let rows;
  try {
    rows = validateRows(
      list.map((row) => ({
        tx: hex(row?.tx, 32),
        token: report.token,
        from: hex(row?.from_address ?? row?.from, 20),
        to: hex(row?.to_address ?? row?.to, 20),
        value: typeof row?.value === "string" ? row.value : undefined,
      })),
      report,
      "dune",
    );
  } catch {
    throw duneFailure("results", "PROVIDER_INVALID_RESPONSE");
  }
  return rows.map((row, index) => {
    const block = blockNumber(list[index]?.block, report);
    if (block === null)
      throw duneFailure("results", "PROVIDER_INVALID_RESPONSE");
    return { ...row, block };
  });
}

function payerAddress(account) {
  const address = account?.address;
  return typeof address === "string" && /^0x[0-9a-fA-F]{40}$/.test(address)
    ? address
    : null;
}

function parseChallenge(header) {
  if (typeof header !== "string" || header.length > 16_000)
    throw duneFailure("execute", "PROVIDER_INVALID_RESPONSE");
  const method = /(?:^|[,\s])method="([^"]*)"/i.exec(header)?.[1] ?? "";
  const intent = /(?:^|[,\s])intent="([^"]*)"/i.exec(header)?.[1] ?? "";
  const encoded = /(?:^|[,\s])request="([^"]*)"/i.exec(header)?.[1];
  if (!encoded) throw duneFailure("execute", "PROVIDER_INVALID_RESPONSE");
  try {
    const request = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8"),
    );
    return { method, intent, request };
  } catch {
    throw duneFailure("execute", "PROVIDER_INVALID_RESPONSE");
  }
}

function assertApproved(challenge) {
  const request = challenge?.request;
  const details = request?.methodDetails ?? {};
  const protocol = details.sessionProtocol;
  if (
    challenge?.method !== approvedPayment.method ||
    challenge?.intent !== approvedPayment.intent ||
    (protocol !== undefined && protocol !== "v1")
  )
    throw duneFailure("execute", "PROVIDER_INVALID_RESPONSE");
  const amount = rawAtoms(request?.amount);
  const suggested = rawAtoms(request?.suggestedDeposit);
  if (
    amount === null ||
    suggested === null ||
    amount <= 0n ||
    suggested <= 0n ||
    request?.decimals !== approvedPayment.decimals
  )
    throw duneFailure("execute", "PROVIDER_INVALID_RESPONSE");
  if (
    details.chainId !== approvedPayment.chainId ||
    !sameAddress(details.escrowContract, approvedPayment.escrow) ||
    !sameAddress(request.currency, approvedPayment.currency) ||
    !sameAddress(request.recipient, approvedPayment.recipient)
  )
    throw duneFailure("execute", "PROVIDER_REFUSED");
  if (amount > spendCapAtoms || suggested > spendCapAtoms)
    throw failure("LIMIT_EXCEEDED");
  return { amount, suggested };
}

function unpaidTransport(transport) {
  if (typeof transport !== "function") throw failure("PAID_RUN_NOT_AUTHORIZED");
  return async function duneUnpaid(url, init = {}) {
    const headers = new Headers(init.headers ?? {});
    for (const name of [...headers.keys()]) {
      if (/authorization|payment|signature|credential/i.test(name))
        headers.delete(name);
    }
    return transport(url, {
      ...init,
      headers,
      credentials: "omit",
      redirect: "manual",
    });
  };
}

async function offlineTransport() {
  throw duneFailure("execute");
}

function offlineRpc({ method }) {
  if (method === "eth_sendRawTransaction" || method === "eth_sendTransaction")
    throw new Error("refusing to broadcast");
  throw duneFailure("execute");
}

export async function probeDunePayment({ transport } = {}) {
  const send = unpaidTransport(transport ?? offlineTransport);
  let response;
  try {
    response = await send(duneExecuteUrl, {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
      },
      body: JSON.stringify({ sql: "SELECT 1 AS value" }),
    });
  } catch (error) {
    if (describeFailure(error)) throw error;
    throw duneFailure("execute");
  }
  const header = response.headers?.get("www-authenticate") ?? "";
  const challenge = parseChallenge(header);
  if (response.status !== 402) throw duneFailure("execute", "PROVIDER_REFUSED");
  return { status: 402, ...challenge };
}

// Tempo gas prices are attodollars (10^-18 USD). TIP-20 atoms are microdollars
// (10^-6 USD). The chain converts with ceil(gas * price / 10^12).
const attodollarsPerAtom = 1_000_000_000_000n;

export function tempoFeeAtoms(gas, price) {
  if (typeof gas !== "bigint" || typeof price !== "bigint") return null;
  if (gas < 0n || price < 0n) return null;
  return (gas * price + attodollarsPerAtom - 1n) / attodollarsPerAtom;
}

function networkFee(tx) {
  return tempoFeeAtoms(tx?.gas, tx?.maxFeePerGas ?? tx?.gasPrice);
}

function tryDecode(abi, data) {
  try {
    return decodeFunctionData({ abi, data });
  } catch {
    return null;
  }
}

function fundingCalls(tx) {
  if (!Array.isArray(tx?.calls) || tx.calls.length === 0)
    throw failure("LIMIT_EXCEEDED");
  const calls = [];
  for (const call of tx.calls) {
    const escrow = tryDecode(escrowAbi, call?.data);
    const approve = escrow ? null : tryDecode(approveAbi, call?.data);
    if (escrow?.functionName === "open" || escrow?.functionName === "topUp")
      calls.push({ kind: escrow.functionName, to: call.to, args: escrow.args });
    else if (approve?.functionName === "approve")
      calls.push({ kind: "approve", to: call.to, args: approve.args });
    else throw failure("LIMIT_EXCEEDED");
  }
  return calls;
}

function withinCeiling(committed) {
  if (committed > spendCapAtoms) throw failure("LIMIT_EXCEEDED");
}

function approveTransaction(tx, journal, payer) {
  if (tx?.chainId !== approvedPayment.chainId)
    throw duneFailure("execute", "PROVIDER_REFUSED");
  if (tx.feeToken && !sameAddress(tx.feeToken, approvedPayment.currency))
    throw duneFailure("execute", "PROVIDER_REFUSED");
  const fee = networkFee(tx);
  if (fee === null) throw failure("LIMIT_EXCEEDED");
  const calls = fundingCalls(tx);
  const opens = calls.filter((call) => call.kind === "open");
  const topUps = calls.filter((call) => call.kind === "topUp");
  const approvals = calls.filter((call) => call.kind === "approve");
  if (opens.length + topUps.length !== 1) throw failure("LIMIT_EXCEEDED");
  if (opens.length === 1) {
    const [payee, token, deposit, salt, authorizedSigner] = opens[0].args;
    if (
      !sameAddress(payee, approvedPayment.recipient) ||
      !sameAddress(token, approvedPayment.currency) ||
      !sameAddress(opens[0].to, approvedPayment.escrow)
    )
      throw duneFailure("execute", "PROVIDER_REFUSED");
    if (journal.channel || typeof deposit !== "bigint" || deposit <= 0n)
      throw failure("LIMIT_EXCEEDED");
    if (
      approvals.length !== 1 ||
      !sameAddress(approvals[0].to, approvedPayment.currency) ||
      !sameAddress(approvals[0].args[0], approvedPayment.escrow) ||
      approvals[0].args[1] !== deposit
    )
      throw failure("LIMIT_EXCEEDED");
    withinCeiling(journal.fees + deposit + fee);
    const channelId = computeId({
      authorizedSigner,
      chainId: approvedPayment.chainId,
      escrowContract: approvedPayment.escrow,
      payee,
      payer,
      salt,
      token,
    });
    journal.fees += fee;
    journal.channel = {
      channelId,
      salt,
      payee,
      token,
      escrow: approvedPayment.escrow,
      chainId: approvedPayment.chainId,
      deposit,
      authorized: 0n,
      confirmedDeposit: null,
      conflictDeposit: null,
    };
    return;
  }
  const [channelId, additional] = topUps[0].args;
  if (
    !journal.channel ||
    !sameHex(channelId, journal.channel.channelId) ||
    !sameAddress(topUps[0].to, approvedPayment.escrow) ||
    typeof additional !== "bigint" ||
    additional <= 0n
  )
    throw failure("LIMIT_EXCEEDED");
  if (
    approvals.length > 1 ||
    (approvals.length === 1 &&
      (!sameAddress(approvals[0].to, approvedPayment.currency) ||
        !sameAddress(approvals[0].args[0], approvedPayment.escrow) ||
        approvals[0].args[1] !== additional))
  )
    throw failure("LIMIT_EXCEEDED");
  withinCeiling(journal.fees + journal.channel.deposit + additional + fee);
  journal.fees += fee;
  journal.channel.deposit += additional;
  journal.channel.confirmedDeposit = null;
}

function approveVoucher(typed, journal) {
  if (typed?.primaryType !== "Voucher")
    throw duneFailure("execute", "PROVIDER_REFUSED");
  if (
    typed.domain?.chainId !== approvedPayment.chainId ||
    !sameAddress(typed.domain?.verifyingContract, approvedPayment.escrow)
  )
    throw duneFailure("execute", "PROVIDER_REFUSED");
  const cumulative = typed.message?.cumulativeAmount;
  if (
    typeof cumulative !== "bigint" ||
    !journal.channel ||
    !sameHex(typed.message?.channelId, journal.channel.channelId)
  )
    throw failure("LIMIT_EXCEEDED");
  withinCeiling(journal.fees + cumulative);
  if (cumulative < 0n || cumulative > journal.channel.deposit)
    throw failure("LIMIT_EXCEEDED");
  if (cumulative > journal.channel.authorized)
    journal.channel.authorized = cumulative;
}

function guardAccount(account, journal, signing, now) {
  const payer = payerAddress(account);
  return new Proxy(account, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if (typeof value !== "function") return value;
      if (prop !== "signTransaction" && prop !== "signTypedData")
        return value.bind(target);
      return async (...args) => {
        if (prop === "signTransaction")
          approveTransaction(args[0], journal, payer);
        else approveVoucher(args[0], journal);
        const start = now();
        try {
          return await value.apply(target, args);
        } finally {
          signing.ms += Math.max(0, now() - start);
        }
      };
    },
  });
}

export function bindTempoRpc(request, { broadcast = false } = {}) {
  return async (args) => {
    if (args?.method === "eth_sendTransaction")
      throw new Error("refusing to broadcast");
    if (args?.method === "eth_sendRawTransaction" && broadcast !== true)
      throw new Error("refusing to broadcast");
    return request(args);
  };
}

function createJournal(payer) {
  return {
    payer,
    submitted: false,
    challengeAmount: 0n,
    fees: 0n,
    channel: null,
  };
}

function absentChannel(chain) {
  return (
    !!chain &&
    !chain.finalized &&
    chain.deposit === 0n &&
    BigInt(chain.payer) === 0n
  );
}

async function readChannel(client, channelId) {
  try {
    const onChain = await getOnChainChannel(
      client,
      approvedPayment.escrow,
      channelId,
    );
    const chain = {
      finalized: onChain.finalized === true,
      payer: onChain.payer,
      payee: onChain.payee,
      token: onChain.token,
      deposit: onChain.deposit,
      settled: onChain.settled,
    };
    return absentChannel(chain) ? null : chain;
  } catch {
    return null;
  }
}

function noteChain(journal, chain) {
  const channel = journal.channel;
  if (!channel || !chain || channel.conflictDeposit !== null) return;
  if (
    !sameAddress(chain.payer, journal.payer) ||
    !sameAddress(chain.payee, channel.payee) ||
    !sameAddress(chain.token, channel.token)
  ) {
    channel.conflictDeposit = chain.deposit;
    return;
  }
  if (!chain.finalized && chain.deposit !== channel.deposit) {
    channel.conflictDeposit = chain.deposit;
    return;
  }
  if (!chain.finalized && chain.deposit === channel.deposit)
    channel.confirmedDeposit = channel.deposit;
}

function paymentDetails(journal, extra = {}) {
  const channel = journal.channel;
  if (!channel) return { provider: "dune", ...extra };
  const deposit = channel.conflictDeposit ?? channel.confirmedDeposit;
  const details = {
    provider: "dune",
    channelId: channel.channelId,
    fee: journal.fees.toString(),
  };
  if (extra.deposit !== undefined) details.deposit = extra.deposit;
  else if (deposit !== null && deposit !== undefined)
    details.deposit = deposit.toString();
  else if (journal.submitted) details.deposit = channel.deposit.toString();
  for (const key of ["operation", "spent", "refund", "closure", "withdrawal"]) {
    if (extra[key] !== undefined) details[key] = extra[key];
  }
  return details;
}

function assertNextChargeFits(journal) {
  if (!journal.channel || journal.challengeAmount <= 0n) return;
  const next = journal.channel.authorized + journal.challengeAmount;
  withinCeiling(journal.fees + next);
  if (next > journal.channel.deposit) throw failure("LIMIT_EXCEEDED");
}

async function readBody(response, operation) {
  if (response?.status === 402)
    throw duneFailure(operation, "PROVIDER_REFUSED");
  if (!response?.ok)
    throw duneFailure(
      operation,
      response?.status >= 500
        ? "PROVIDER_UNAVAILABLE"
        : "PROVIDER_INVALID_RESPONSE",
    );
  const text = await response.text();
  if (text.length > 8_000_000)
    throw duneFailure(operation, "PROVIDER_INVALID_RESPONSE");
  try {
    return JSON.parse(text);
  } catch {
    throw duneFailure(operation, "PROVIDER_INVALID_RESPONSE");
  }
}

function executionId(value) {
  return typeof value === "string" && /^[A-Za-z0-9]{20,40}$/.test(value)
    ? value
    : null;
}

function acceptPage(page, id, collected, total, report) {
  if (page?.execution_id !== id || page?.state !== completed)
    throw duneFailure("results", "PROVIDER_INVALID_RESPONSE");
  const reported = page?.result?.metadata?.total_row_count;
  if (!Number.isSafeInteger(reported) || reported < 0 || reported > maxRows)
    throw duneFailure("results", "PROVIDER_INVALID_RESPONSE");
  if (total !== null && reported !== total)
    throw duneFailure("results", "PROVIDER_INVALID_RESPONSE");
  const rows = normalizeDuneRows(page, report);
  if (reported === 0) {
    if (
      rows.length !== 0 ||
      collected !== 0 ||
      (page.next_offset !== undefined && page.next_offset !== null)
    )
      throw duneFailure("results", "PROVIDER_INVALID_RESPONSE");
    return { rows, total: 0, done: true };
  }
  if (rows.length === 0 || collected + rows.length > reported)
    throw duneFailure("results", "PROVIDER_INVALID_RESPONSE");
  const have = collected + rows.length;
  const next = page.next_offset;
  if (have < reported) {
    if (next !== have)
      throw duneFailure("results", "PROVIDER_INVALID_RESPONSE");
  } else if (next !== undefined && next !== null)
    throw duneFailure("results", "PROVIDER_INVALID_RESPONSE");
  return { rows, total: reported, done: have === reported };
}

function receiptAmount(receipt, field) {
  if (!receipt || receipt[field] === undefined) return null;
  const amount = rawAtoms(String(receipt[field]));
  if (amount === null) throw duneFailure("close", "PROVIDER_INVALID_RESPONSE");
  return amount;
}

function settle(journal, chain, receipt) {
  const channel = journal.channel;
  if (
    channel?.conflictDeposit !== null &&
    channel?.conflictDeposit !== undefined
  )
    throw failure(
      "PAYMENT_UNCERTAIN",
      paymentDetails(journal, {
        operation: "close",
        closure: "conflict",
      }),
    );
  if (!channel?.confirmedDeposit || !chain)
    throw failure(
      "PAYMENT_UNCERTAIN",
      paymentDetails(journal, {
        operation: "close",
        closure: chain?.finalized ? "finalized" : chain ? "open" : "unknown",
        withdrawal: chain?.finalized ? undefined : "escrow.withdraw",
      }),
    );
  if (!chain.finalized)
    throw failure(
      "PAYMENT_UNCERTAIN",
      paymentDetails(journal, {
        operation: "close",
        closure: "open",
        withdrawal: "escrow.withdraw",
      }),
    );
  if (
    !sameAddress(chain.payer, journal.payer) ||
    !sameAddress(chain.payee, channel.payee) ||
    !sameAddress(chain.token, channel.token) ||
    (chain.deposit !== 0n && chain.deposit !== channel.confirmedDeposit) ||
    chain.settled > channel.confirmedDeposit
  )
    throw failure(
      "PAYMENT_UNCERTAIN",
      paymentDetails(journal, {
        operation: "close",
        deposit: chain.deposit.toString(),
        closure: "conflict",
      }),
    );
  const spent = chain.settled;
  const refund = channel.confirmedDeposit - spent;
  const receiptSpent = receiptAmount(receipt, "spent");
  const receiptDeposit = receiptAmount(receipt, "deposit");
  const receiptRefund = receiptAmount(receipt, "refund");
  if (
    (receipt?.channelId && !sameHex(receipt.channelId, channel.channelId)) ||
    (receiptSpent !== null && receiptSpent !== spent) ||
    (receiptDeposit !== null && receiptDeposit !== channel.confirmedDeposit) ||
    (receiptRefund !== null && receiptRefund !== refund)
  )
    throw failure(
      "PAYMENT_UNCERTAIN",
      paymentDetails(journal, {
        operation: "close",
        spent: spent.toString(),
        refund: refund.toString(),
        closure: "conflict",
      }),
    );
  withinCeiling(journal.fees + channel.confirmedDeposit);
  return {
    channelId: channel.channelId,
    deposit: channel.confirmedDeposit,
    refund,
    amount: spent,
    fee: journal.fees,
    txHash: typeof receipt?.txHash === "string" ? receipt.txHash : "",
  };
}

async function attemptClose(session) {
  try {
    return (await session.close()) ?? null;
  } catch (error) {
    if (describeFailure(error)) throw error;
    return null;
  }
}

async function closeAndVerify(session, client, journal) {
  const confirmed = journal.channel?.confirmedDeposit;
  if (!journal.submitted && (confirmed === undefined || confirmed === null)) {
    if (session) await attemptClose(session);
    return null;
  }
  let receipt = await attemptClose(session);
  let chain = journal.channel
    ? await readChannel(client, journal.channel.channelId)
    : null;
  noteChain(journal, chain);
  if (journal.channel && journal.channel.conflictDeposit !== null)
    return settle(journal, chain, receipt);
  if (chain?.finalized) return settle(journal, chain, receipt);
  if (chain && !chain.finalized && session?.opened) {
    receipt = await attemptClose(session);
    chain = await readChannel(client, journal.channel.channelId);
    noteChain(journal, chain);
    if (chain?.finalized) return settle(journal, chain, receipt);
  }
  return settle(journal, chain, receipt);
}

function annotate(error, journal, payment) {
  const described = describeFailure(error);
  const code = described?.code ?? "PROVIDER_UNAVAILABLE";
  const operation = described?.details?.operation ?? "execute";
  if (payment)
    return failure(code, {
      ...described?.details,
      ...paymentDetails(journal, {
        operation,
        spent: payment.amount.toString(),
        refund: payment.refund.toString(),
        closure: "finalized",
      }),
      deposit: payment.deposit.toString(),
    });
  if (!journal.channel) {
    return described ? error : duneFailure(operation);
  }
  return failure(code, {
    ...described?.details,
    ...paymentDetails(journal, {
      operation,
      closure: described?.details?.closure ?? "unknown",
      withdrawal: described?.details?.withdrawal,
    }),
  });
}

export async function runDunePoolTransfers({
  account,
  paid = false,
  allowLive = duneMppLive,
  report = scope("day"),
  sql = poolTransferSql(report),
  sleep = (ms) => new Promise((done) => setTimeout(done, ms)),
  now = () => performance.now(),
  pollIntervalMs = 2000,
  maxPolls = 90,
  transport = offlineTransport,
  rpc = offlineRpc,
} = {}) {
  if (paid !== true) throw failure("PAID_RUN_NOT_AUTHORIZED");
  const payer = payerAddress(account);
  if (!payer) throw failure("ACCOUNT_REQUIRED");
  if (allowLive !== true) throw failure("PAID_RUN_NOT_AUTHORIZED");
  const started = now();
  const signing = { ms: 0 };
  const journal = createJournal(payer);
  let session = null;
  let client = null;
  let finished = false;
  let settlement = null;
  const finish = async () => {
    if (finished) return settlement;
    finished = true;
    settlement = await closeAndVerify(session, client, journal);
    return settlement;
  };
  let operation = "execute";
  try {
    const challenge = await probeDunePayment({ transport });
    const approved = assertApproved(challenge);
    journal.challengeAmount = approved.amount;
    if (tempo.id !== tempoChainId)
      throw duneFailure("execute", "PROVIDER_REFUSED");
    client = createClient({
      chain: tempo,
      transport: custom({
        request: bindTempoRpc(rpc, { broadcast: rpc !== offlineRpc }),
      }),
    });
    const fetcher = async (url, init) => {
      const headers = new Headers(init?.headers ?? {});
      if (headers.has("authorization")) journal.submitted = true;
      return transport(url, init);
    };
    session = sessionManager({
      account: guardAccount(account, journal, signing, now),
      maxDeposit: spendCap,
      escrowContract: approvedPayment.escrow,
      decimals: approvedPayment.decimals,
      fetch: fetcher,
      client,
    });
    const paidFetch = async (url, init) => {
      assertNextChargeFits(journal);
      let response;
      try {
        response = await session.fetch(url, init);
      } catch (error) {
        if (describeFailure(error)) throw error;
        throw duneFailure(operation);
      }
      const body = await readBody(response, operation);
      if (journal.channel) {
        noteChain(
          journal,
          await readChannel(client, journal.channel.channelId),
        );
        if (journal.channel.conflictDeposit !== null)
          throw failure(
            "PAYMENT_UNCERTAIN",
            paymentDetails(journal, {
              operation,
              closure: "conflict",
            }),
          );
      }
      return body;
    };
    const execution = await paidFetch(duneExecuteUrl, {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
      },
      body: JSON.stringify({ sql }),
    });
    const id = executionId(execution?.execution_id);
    if (!id) throw duneFailure("execute", "PROVIDER_INVALID_RESPONSE");
    operation = "status";
    let state = "";
    for (let attempt = 0; attempt < maxPolls; attempt += 1) {
      const status = await paidFetch(
        `${duneOrigin}/api/v1/execution/${id}/status`,
      );
      if (status?.execution_id !== id)
        throw duneFailure("status", "PROVIDER_INVALID_RESPONSE");
      state = status?.state;
      if (state === completed) break;
      if (
        state === "QUERY_STATE_FAILED" ||
        status?.is_execution_finished === true ||
        !pendingStates.has(state)
      )
        throw duneFailure("status", "PROVIDER_INVALID_RESPONSE");
      await sleep(pollIntervalMs);
    }
    if (state !== completed) throw duneFailure("status");
    operation = "results";
    const rows = [];
    let total = null;
    for (;;) {
      const remaining = (total ?? maxRows) - rows.length;
      if (remaining <= 0) break;
      const page = await paidFetch(
        `${duneOrigin}/api/v1/execution/${id}/results?limit=${remaining}&offset=${rows.length}`,
      );
      const accepted = acceptPage(page, id, rows.length, total, report);
      rows.push(...accepted.rows);
      total = accepted.total;
      if (accepted.done) break;
    }
    if (total !== rows.length)
      throw duneFailure("results", "PROVIDER_INVALID_RESPONSE");
    const cost = await finish();
    if (!cost) throw duneFailure("close", "PAYMENT_UNCERTAIN");
    const elapsed = Math.max(0, now() - started);
    const wallet = Math.max(0, signing.ms);
    const query = Math.max(0, elapsed - wallet);
    const txHash = cost.txHash;
    return {
      status: "done",
      livePaidRun: true,
      rows,
      payments: [
        {
          id: "dune-session",
          phase: "query",
          action: "session",
          amount: cost.amount.toString(),
          depositAmount: cost.deposit.toString(),
          refundAmount: cost.refund.toString(),
          feeAmount: cost.fee.toString(),
          walletMs: wallet,
          confirmed: true,
          receipt: /^0x[0-9a-f]{64}$/i.test(txHash)
            ? { transaction: txHash }
            : null,
        },
      ],
      events: [{ action: "session", phase: "query", elapsedMs: query }],
      timing: { query, preparation: 0, provenance: 0, wallet, total: elapsed },
      cost: {
        deposit: cost.deposit.toString(),
        refund: cost.refund.toString(),
        amount: cost.amount.toString(),
        fee: cost.fee.toString(),
      },
    };
  } catch (error) {
    if (!finished && session) {
      try {
        await finish();
      } catch (closeError) {
        throw annotate(closeError, journal, null);
      }
    }
    throw annotate(error, journal, settlement);
  }
}
