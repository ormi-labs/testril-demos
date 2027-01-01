import { createServer } from "node:http";
import { recoverTypedDataAddress } from "viem";

const network = "eip155:8453";
// Every quote is flat, so a test knows each price without counting.
export const materializeAtoms = 10000;
export const readAtoms = 100;

// x402 batch-settlement voucher domain, as Testril's escrow verifies it.
const voucherDomain = {
  name: "x402 Batch Settlement",
  version: "1",
  chainId: 8453,
  verifyingContract: "0x4020074e9dF2ce1deE5A9C1b5c3f541D02a10003",
};
const voucherTypes = {
  Voucher: [
    { name: "channelId", type: "bytes32" },
    { name: "maxClaimableAmount", type: "uint128" },
  ],
};

const anchorBlock = 26316189;
const anchorMs = Date.parse("2026-11-01T00:00:00Z");
const blockMs = 12000;
const periodMs = { hour: 3600000, day: 86400000 };
const retiredFields = ["from_hour", "from_day", "from_month"];

export function blockAt(time) {
  return anchorBlock + Math.ceil((Date.parse(time) - anchorMs) / blockMs);
}

function blockRange(window) {
  return "from_time" in window
    ? [blockAt(window.from_time), blockAt(window.to_time)]
    : [window.from_block, window.to_block];
}

export function resolveWindow(window) {
  const [from_block, to_block] = blockRange(window);
  return { from_block, to_block };
}

function startsPeriod(time, by) {
  const ms = Date.parse(time);
  return by === "month"
    ? new Date(ms).getUTCDate() === 1 && ms % periodMs.day === 0
    : ms % periodMs[by] === 0;
}

const blocksIn = (window) => {
  const [from, to] = blockRange(window);
  return to - from;
};

function monthsBetween(from, to) {
  const months = (time) =>
    new Date(time).getUTCFullYear() * 12 + new Date(time).getUTCMonth();
  return months(to) - months(from);
}

function jobSize(bind, window) {
  const by = bind.params.by;
  if (!by) return { unit: "steps", total: blocksIn(window) };
  const span = Date.parse(window.to_time) - Date.parse(window.from_time);
  const total =
    by === "month"
      ? monthsBetween(window.from_time, window.to_time)
      : span / periodMs[by];
  return { unit: `${by}s`, total };
}

function nativeRows(bind, window) {
  const owners = bind.params.owners.map((owner) => owner.toLowerCase());
  const by = bind.params.by;
  if (!by) {
    const [from, to] = blockRange(window);
    return Array.from({ length: to - from }, (_, i) =>
      owners.map((owner) => ({ block: from + i, owner, balance: "0" })),
    ).flat();
  }
  const first = Date.parse(window.from_time);
  const hours = (Date.parse(window.to_time) - first) / periodMs.hour;
  return Array.from({ length: hours }, (_, i) =>
    owners.map((owner) => ({
      hour: new Date(first + i * periodMs.hour).toISOString().slice(0, 13),
      owner,
      balance: "0",
    })),
  ).flat();
}

function defaultRows(bind, window) {
  if (bind.function_slug === "native.balance") return nativeRows(bind, window);
  if (bind.params.by)
    return [{ [bind.params.by]: window.from_time.slice(0, 10) }];
  const [from, to] = blockRange(window);
  return Array.from({ length: to - from }, (_, i) => ({ block: from + i }));
}
const key = (id, window) => `${id} ${JSON.stringify(window)}`;
const windowOf = ({ bound_function_id: _, cursor: __, ...window }) => window;

function quote(amount, tool) {
  return {
    x402Version: 2,
    error: "payment_required",
    resource: { url: `mcp://tool/${tool}`, mimeType: "application/json" },
    accepts: [
      {
        scheme: "batch-settlement",
        network,
        asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
        amount: String(amount),
        payTo: "0x4559A18661B816F05220C053A551172eD3015e52",
        maxTimeoutSeconds: 3600,
        extra: {
          name: "USDC",
          version: "2",
          minDeposit: "10000",
          receiverAuthorizer: "0x91b0959aee451c0001a05dc0bf5bfdc9f60f086b",
          withdrawDelay: 172800,
        },
      },
    ],
  };
}

function refusedWithFreshQuote(amount, tool) {
  return { ...quote(amount, tool), error: "materialize_holes_taken" };
}

export function fakeTestril({
  rows = defaultRows,
  indexed = [],
  busy = [],
  holesTaken = [],
  pageSize = 100000,
  cursorFault,
  readQuote = readAtoms,
}) {
  const bound = new Map();
  const calls = [];
  const charges = [];
  const payments = [];
  const channels = new Map();
  const covered = new Set();
  const jobs = new Map();
  const polls = new Map();
  const served = new Set();

  async function pay(payment, amount) {
    const { type, channelConfig, voucher, deposit } = payment.payload;
    const signer = await recoverTypedDataAddress({
      domain: voucherDomain,
      types: voucherTypes,
      primaryType: "Voucher",
      message: {
        channelId: voucher.channelId,
        maxClaimableAmount: BigInt(voucher.maxClaimableAmount),
      },
      signature: voucher.signature,
    });
    if (signer !== channelConfig.payerAuthorizer)
      throw new Error(
        "The fake rejected a voucher not signed for its channel.",
      );
    const channel = channels.get(voucher.channelId) ?? {
      balance: 0n,
      charged: 0n,
    };
    if (type === "deposit") channel.balance += BigInt(deposit.amount);
    if (BigInt(voucher.maxClaimableAmount) !== channel.charged + BigInt(amount))
      throw new Error("The fake rejected a voucher off the charged total.");
    if (channel.charged + BigInt(amount) > channel.balance)
      throw new Error("The fake rejected a voucher above the balance.");
    channel.charged += BigInt(amount);
    channels.set(voucher.channelId, channel);
    payments.push({ type, payer: channelConfig.payer, signer });
    return {
      success: true,
      network,
      payer: channelConfig.payer.toLowerCase(),
      transaction: "",
      extra: {
        chargedAmount: String(amount),
        channelState: { chargedCumulativeAmount: String(channel.charged) },
      },
    };
  }

  // A read answers pageSize rows per call and names the next page's cursor.
  // A cursorFault makes the fake misbehave in one way, for the guard tests.
  function readPage(bind, window, args) {
    const all = rows(bind, window);
    const page = args.cursor ? Number(args.cursor.slice("page:".length)) : 1;
    const range = resolveWindow(window);
    const honest =
      page * pageSize < all.length ? `page:${page + 1}` : undefined;
    const next =
      {
        repeat: "page:2",
        number: page === 1 ? 2 : undefined,
        endless: `page:${page + 1}`,
      }[cursorFault] ?? honest;
    return {
      values: all.slice((page - 1) * pageSize, page * pageSize),
      ...range,
      ...(cursorFault === "moving" &&
        page >= 2 && { from_block: range.from_block + 1 }),
      ...(next !== undefined && { next_cursor: next }),
    };
  }

  async function answer(tool, args, payment) {
    calls.push({ tool, args, paid: Boolean(payment) });
    if (tool === "bind") {
      if (args.function_slug === "erc20.token_balance" && !args.params.reads)
        return {
          outcome: "error",
          kind: "invalid_params",
          message: "`erc20.token_balance` needs `reads`",
        };
      const id = `sha256:${args.function_slug}:${JSON.stringify(args.params)}`;
      bound.set(id, args);
      return { outcome: "success", bound_function_id: id };
    }
    if (tool === "inspect") {
      const job = jobs.get(args.job_id);
      const poll = (polls.get(args.job_id) ?? 0) + 1;
      polls.set(args.job_id, poll);
      const finished = poll > 1;
      if (finished && job.key) covered.add(job.key);
      return {
        outcome: "success",
        state: finished ? "done" : "running",
        [`${job.unit}_done`]: finished ? job.total : Math.floor(job.total / 2),
        [`${job.unit}_total`]: job.total,
      };
    }
    const id = args.bound_function_id;
    const bind = bound.get(id);
    const window = windowOf(args);
    const retired = retiredFields.find((field) => field in window);
    if (retired)
      return {
        outcome: "error",
        kind: "invalid_params",
        message: `\`${tool}\` takes no field \`${retired}\``,
      };
    const by = bind.params.by;
    if (
      by &&
      "from_time" in window &&
      !(startsPeriod(window.from_time, by) && startsPeriod(window.to_time, by))
    )
      return {
        outcome: "error",
        kind: "invalid_params",
        message: `a window over a function bound by ${by} must start and end on a UTC ${by} start`,
      };
    if (tool === "materialize") {
      const busyJob = busy.find(
        (b) => b.function_slug === bind.function_slug && !served.has(b),
      );
      if (busyJob) {
        served.add(busyJob);
        jobs.set(busyJob.job_id, {
          key: busyJob.partial ? undefined : key(id, window),
          ...jobSize(bind, window),
        });
        return {
          outcome: "error",
          kind: "state",
          remedy: [
            {
              call: {
                tool: "inspect",
                arguments: { subject: "job", job_id: busyJob.job_id },
              },
            },
          ],
        };
      }
      if (indexed.includes(bind.function_slug) || covered.has(key(id, window)))
        return {
          outcome: "error",
          kind: "state",
          remedy: [{ call: { tool: "read", arguments: args } }],
        };
    }
    const amount = tool === "materialize" ? materializeAtoms : readQuote;
    if (!payment) return quote(amount, tool);
    if (tool === "materialize" && holesTaken.includes(bind.function_slug)) {
      holesTaken.splice(holesTaken.indexOf(bind.function_slug), 1);
      covered.add(key(id, window));
      return refusedWithFreshQuote(amount, tool);
    }
    const settled = await pay(payment, amount);
    charges.push({ tool, amount });
    const receipt = {
      state: "paid",
      amount: { atoms: String(amount), currency: "usage_credits" },
    };
    if (tool === "materialize") {
      const jobId = `job:${jobs.size + 1}`;
      jobs.set(jobId, { key: key(id, window), ...jobSize(bind, window) });
      return { outcome: "success", job: { job_id: jobId }, receipt, settled };
    }
    return {
      outcome: "success",
      ...readPage(bind, window, args),
      receipt,
      settled,
    };
  }

  const server = createServer(async (request, response) => {
    let text = "";
    for await (const chunk of request) text += chunk;
    if (!text) {
      response.writeHead(405);
      return response.end();
    }
    const input = JSON.parse(text);
    if (input.id === undefined) {
      response.writeHead(202);
      return response.end();
    }
    let result;
    if (input.method === "initialize")
      result = {
        protocolVersion: input.params.protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: "fake-testril", version: "1" },
      };
    else {
      const { name, arguments: args, _meta } = input.params;
      const { settled, ...value } = await answer(
        name,
        args,
        _meta?.["x402/payment"],
      );
      result = {
        isError: value.x402Version !== undefined,
        structuredContent: value,
        content: [{ type: "text", text: JSON.stringify(value) }],
        ...(settled && { _meta: { "x402/payment-response": settled } }),
      };
    }
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ jsonrpc: "2.0", id: input.id, result }));
  });

  return {
    calls,
    charges,
    payments,
    async listen() {
      await new Promise((done) => server.listen(0, "127.0.0.1", done));
      return `http://127.0.0.1:${server.address().port}/mcp`;
    },
    async close() {
      server.closeAllConnections();
      await new Promise((done) => server.close(done));
    },
  };
}
