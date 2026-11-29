import { scope, maxRows, validateRows } from "../public/model.js";
import { failure, describeFailure } from "./errors.mjs";

export const tempoChainId = 4217;
export const duneOrigin = "https://api.dune.com";
export const duneExecuteUrl = `${duneOrigin}/api/v1/sql/execute`;
export const spendCap = "15";
export const spendCapAtoms = 15_000_000n;
const pendingStates = new Set([
  "QUERY_STATE_PENDING",
  "QUERY_STATE_EXECUTING",
  "QUERY_STATE_RUNNING",
  "QUERY_STATE_QUEUED",
]);
const integer = /^(0|[1-9]\d*)$/;

function duneFailure(operation, code = "PROVIDER_UNAVAILABLE") {
  return failure(code, { provider: "dune", operation });
}

export function depositAtoms(value, cap = spendCapAtoms) {
  if (typeof value !== "string" || !/^\d+(\.\d+)?$/.test(value))
    throw failure("LIMIT_EXCEEDED");
  const [whole, fraction = ""] = value.split(".");
  if (fraction.length > 6 || whole.length > 8) throw failure("LIMIT_EXCEEDED");
  const amount =
    BigInt(whole) * 1_000_000n + BigInt(fraction.padEnd(6, "0") || "0");
  if (amount <= 0n || amount > cap) throw failure("LIMIT_EXCEEDED");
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
    "CAST(value AS VARCHAR) AS value",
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
  return rows;
}

function readDeposit(session) {
  const value = session?.state?.deposit ?? session?.deposit;
  if (typeof value === "bigint" && value >= 0n) return value;
  if (typeof value === "string" && integer.test(value)) return BigInt(value);
  return null;
}

export function settlement(deposit, receipt) {
  const explicit =
    typeof receipt?.deposit === "string" &&
    typeof receipt?.refund === "string" &&
    integer.test(receipt.deposit) &&
    integer.test(receipt.refund);
  const deposited = explicit ? BigInt(receipt.deposit) : deposit;
  if (typeof deposited !== "bigint")
    throw duneFailure("close", "PROVIDER_INVALID_RESPONSE");
  const refund = explicit
    ? BigInt(receipt.refund)
    : typeof receipt?.spent === "string" && integer.test(receipt.spent)
      ? deposited - BigInt(receipt.spent)
      : null;
  if (typeof refund !== "bigint" || refund < 0n || refund > deposited)
    throw duneFailure("close", "PROVIDER_INVALID_RESPONSE");
  return { deposit: deposited, refund, amount: deposited - refund };
}

function watchSigning(account, bucket, now) {
  if (!account || typeof account !== "object")
    throw duneFailure("execute", "PROVIDER_UNAVAILABLE");
  return new Proxy(account, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if (typeof value !== "function") return value;
      const name = String(prop);
      if (!/^sign([A-Z]|$)/.test(name)) return value.bind(target);
      return (...args) => {
        const start = now();
        const finish = () => {
          bucket.ms += now() - start;
        };
        try {
          const result = value.apply(target, args);
          if (result && typeof result.then === "function")
            return result.then(
              (resolved) => {
                finish();
                return resolved;
              },
              (error) => {
                finish();
                throw error;
              },
            );
          finish();
          return result;
        } catch (error) {
          finish();
          throw error;
        }
      };
    },
  });
}

export async function createTempoSession({ account, maxDeposit, fetch }) {
  const { tempo } = await import("mppx/client");
  const parameters = {
    account,
    maxDeposit,
    allowedChainIds: [tempoChainId],
    ...(fetch ? { fetch } : {}),
  };
  // Dune's snippet calls tempo.session().fetch(). Installed mppx exposes
  // fetch and close on the session manager; the plugin result has neither.
  const opened = tempo.session(parameters);
  if (
    typeof opened?.fetch === "function" &&
    typeof opened?.close === "function"
  )
    return opened;
  return tempo.session.manager(parameters);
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

export async function probeDunePayment({ fetcher }) {
  let response;
  try {
    response = await fetcher(duneExecuteUrl, {
      method: "POST",
      redirect: "manual",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
      },
      body: JSON.stringify({ sql: "SELECT 1 AS value" }),
    });
  } catch {
    throw duneFailure("execute");
  }
  const header = response.headers?.get("www-authenticate") ?? "";
  const method = /method="([^"]+)"/i.exec(header)?.[1] ?? "";
  const intent = /intent="([^"]+)"/i.exec(header)?.[1] ?? "";
  if (response.status !== 402 || method !== "tempo" || intent !== "session")
    throw duneFailure("execute", "PROVIDER_INVALID_RESPONSE");
  return { status: 402, method, intent };
}

export async function runDunePoolTransfers({
  account,
  paid = false,
  createSession = createTempoSession,
  report = scope("day"),
  sql = poolTransferSql(report),
  maxDeposit = spendCap,
  cap = spendCapAtoms,
  sleep = (ms) => new Promise((done) => setTimeout(done, ms)),
  now = () => performance.now(),
  pollIntervalMs = 2000,
  maxPolls = 90,
  fetcher,
} = {}) {
  if (paid !== true) throw failure("PAID_RUN_NOT_AUTHORIZED");
  depositAtoms(maxDeposit, cap);
  const signing = { ms: 0 };
  const session = await createSession({
    account: watchSigning(account, signing, now),
    maxDeposit,
    fetch: fetcher,
  });
  let operation = "execute";
  let closed = false;
  const closeSession = async () => {
    if (closed) return undefined;
    closed = true;
    try {
      return await session.close();
    } catch {
      throw duneFailure("close", "PAYMENT_UNCERTAIN");
    }
  };
  const paidFetch = async (url, init) => {
    if (typeof session.cumulative === "bigint" && session.cumulative > cap)
      throw failure("LIMIT_EXCEEDED");
    let response;
    try {
      response = await session.fetch(url, init);
    } catch (error) {
      if (describeFailure(error)) throw error;
      throw duneFailure(operation);
    }
    if (typeof session.cumulative === "bigint" && session.cumulative > cap)
      throw failure("LIMIT_EXCEEDED");
    return readBody(response, operation);
  };
  const started = now();
  try {
    const execution = await paidFetch(duneExecuteUrl, {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
      },
      body: JSON.stringify({ sql }),
    });
    const id = execution?.execution_id;
    if (typeof id !== "string" || !/^[A-Za-z0-9]{20,40}$/.test(id))
      throw duneFailure("execute", "PROVIDER_INVALID_RESPONSE");
    operation = "status";
    let state = "";
    for (let attempt = 0; attempt < maxPolls; attempt++) {
      const status = await paidFetch(
        `${duneOrigin}/api/v1/execution/${id}/status`,
      );
      state = status?.state;
      if (state === "QUERY_STATE_COMPLETED") break;
      if (
        state === "QUERY_STATE_FAILED" ||
        status?.is_execution_finished === true ||
        !pendingStates.has(state)
      )
        throw duneFailure("status", "PROVIDER_INVALID_RESPONSE");
      await sleep(pollIntervalMs);
    }
    if (state !== "QUERY_STATE_COMPLETED") throw duneFailure("status");
    operation = "results";
    const rows = [];
    let offset = 0;
    for (;;) {
      const page = await paidFetch(
        `${duneOrigin}/api/v1/execution/${id}/results?limit=${maxRows}&offset=${offset}`,
      );
      const batch = normalizeDuneRows(page, report);
      if (rows.length + batch.length > maxRows)
        throw duneFailure("results", "PROVIDER_INVALID_RESPONSE");
      rows.push(...batch);
      const next = page.next_offset;
      const total = page.result?.metadata?.total_row_count;
      if (next === undefined || next === null) {
        if (typeof total === "number" && total !== rows.length)
          throw duneFailure("results", "PROVIDER_INVALID_RESPONSE");
        break;
      }
      if (!Number.isSafeInteger(next) || next <= offset)
        throw duneFailure("results", "PROVIDER_INVALID_RESPONSE");
      offset = next;
    }
    const deposited = readDeposit(session);
    const receipt = await closeSession();
    const cost = settlement(deposited, receipt);
    if (cost.deposit > cap || cost.amount > cap)
      throw failure("LIMIT_EXCEEDED");
    const elapsed = Math.max(0, now() - started);
    const wallet = Math.max(0, signing.ms);
    const query = Math.max(0, elapsed - wallet);
    const txHash = receipt?.txHash;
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
          walletMs: wallet,
          confirmed: true,
          receipt:
            typeof txHash === "string" && /^0x[0-9a-f]{64}$/i.test(txHash)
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
      },
    };
  } catch (error) {
    await closeSession();
    if (describeFailure(error)) throw error;
    throw duneFailure(operation);
  }
}
