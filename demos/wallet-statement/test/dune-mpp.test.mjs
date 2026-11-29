import test from "node:test";
import assert from "node:assert/strict";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { decodeFunctionData, encodeAbiParameters } from "viem";
import { Challenge } from "mppx";
import { SessionLegacy } from "mppx/tempo";
import { phaseDuration, scope } from "../public/model.js";
import { describeFailure } from "../src/errors.mjs";
import * as dune from "../src/dune-mpp.mjs";
import {
  approvedPayment,
  bindTempoRpc,
  depositAtoms,
  duneExecuteUrl,
  poolTransferSql,
  probeDunePayment,
  runDunePoolTransfers,
  spendCapAtoms,
  tempoFeeAtoms,
} from "../src/dune-mpp.mjs";

const report = scope("day");
const pool = "0x88e6a0c2ddd26feeb64f039a2c41296fcb3f5640";
const other = "0x2222222222222222222222222222222222222222";
const tx = `0x${"11".repeat(32)}`;
const executionId = "01HKZJ2683PHF9Q9PHHQ8FW4Q1";
const liveRequest = {
  amount: "4000000",
  currency: approvedPayment.currency,
  decimals: 6,
  methodDetails: {
    chainId: approvedPayment.chainId,
    escrowContract: approvedPayment.escrow,
  },
  recipient: approvedPayment.recipient,
  suggestedDeposit: "10000000",
};

function challengeHeader(request = liveRequest) {
  return Challenge.serialize(
    Challenge.from({
      id: "dune-fixture",
      realm: "api.dune.com",
      method: "tempo",
      intent: "session",
      expires: "2027-01-01T00:00:00Z",
      request,
    }),
  );
}

function mergedRequest(override = {}) {
  return {
    ...liveRequest,
    ...override,
    methodDetails: {
      ...liveRequest.methodDetails,
      ...override.methodDetails,
    },
  };
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function transfer(value = "1000000") {
  return {
    tx,
    from_address: pool,
    to_address: other,
    value,
    block: 26381235,
  };
}

function page(
  rows,
  { next, total = rows.length, id = executionId, omitTotal = false } = {},
) {
  return {
    execution_id: id,
    state: "QUERY_STATE_COMPLETED",
    result: {
      rows,
      ...(omitTotal ? {} : { metadata: { total_row_count: total } }),
    },
    ...(next === undefined ? {} : { next_offset: next }),
  };
}

function encodeChannel({ payer, deposit, settled, finalized }) {
  return encodeAbiParameters(
    [
      {
        type: "tuple",
        components: [
          { name: "finalized", type: "bool" },
          { name: "closeRequestedAt", type: "uint64" },
          { name: "payer", type: "address" },
          { name: "payee", type: "address" },
          { name: "token", type: "address" },
          { name: "authorizedSigner", type: "address" },
          { name: "deposit", type: "uint128" },
          { name: "settled", type: "uint128" },
        ],
      },
    ],
    [
      {
        finalized,
        closeRequestedAt: 0n,
        payer,
        payee: approvedPayment.recipient,
        token: approvedPayment.currency,
        authorizedSigner: payer,
        deposit,
        settled,
      },
    ],
  );
}

function receiptHeader({ channelId, spent, deposit, refund }) {
  return Buffer.from(
    JSON.stringify({
      method: "tempo",
      intent: "session",
      status: "success",
      timestamp: "2027-01-01T00:00:00.000Z",
      reference: channelId,
      challengeId: "dune-fixture",
      channelId,
      acceptedCumulative: spent,
      spent,
      txHash: `0x${"ab".repeat(32)}`,
      ...(deposit === undefined ? {} : { deposit }),
      ...(refund === undefined ? {} : { refund }),
    }),
  ).toString("base64url");
}

function credentialPayload(authorization) {
  const encoded = authorization
    .trim()
    .replace(/^Payment\s+/i, "")
    .split(",")[0]
    .trim();
  return JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")).payload;
}

function world(options = {}) {
  const request = mergedRequest(options.request);
  const header = challengeHeader(request);
  const altHeader = challengeHeader(mergedRequest(options.altRequest ?? {}));
  const account = privateKeyToAccount(generatePrivateKey());
  const signs = { transaction: 0, typed: 0 };
  const signer = new Proxy(account, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if (prop !== "signTransaction" && prop !== "signTypedData")
        return typeof value === "function" ? value.bind(target) : value;
      return async (...args) => {
        if (prop === "signTransaction") signs.transaction += 1;
        else signs.typed += 1;
        return value.apply(target, args);
      };
    },
  });
  const calls = [];
  const state = {
    closes: 0,
    paid: 0,
    unpaid: 0,
    sends: [],
    chainDeposit: options.chainDeposit ?? 10_000_000n,
  };
  const pages = options.pages ?? [page([transfer()])];
  const statuses = options.statuses ?? [
    { execution_id: executionId, state: "QUERY_STATE_COMPLETED" },
  ];
  let pageIndex = 0;
  let statusIndex = 0;
  state.settled = () => BigInt(state.paid) * BigInt(request.amount);
  const transport = async (url, init) => {
    const headers = new Headers(init?.headers ?? {});
    const auth = headers.get("authorization");
    const method = init?.method ?? "GET";
    const body = init?.body ?? null;
    calls.push({
      url: String(url),
      auth: Boolean(auth),
      method,
      body,
      credentials: init?.credentials ?? null,
      redirect: init?.redirect ?? null,
    });
    if (
      auth &&
      method === "POST" &&
      (body === null || body === undefined || body === "")
    ) {
      state.closes += 1;
      if (options.closeMode === "error")
        return new Response("no", { status: 500 });
      if (options.closeMode === "empty")
        return new Response(null, { status: 200 });
      const payload = credentialPayload(auth);
      const spent = (options.receiptSpent ?? state.settled()).toString();
      return new Response(null, {
        status: 200,
        headers: {
          "payment-receipt": receiptHeader({
            channelId: payload.channelId,
            spent,
            deposit: options.receiptDeposit,
            refund: options.receiptRefund,
          }),
        },
      });
    }
    if (!auth) {
      if (String(url).includes("/status") && options.payStatus !== true)
        return json(statuses[Math.min(statusIndex, statuses.length - 1)]);
      if (String(url).includes("/results") && options.payResults === false)
        return json(pages[Math.min(pageIndex, pages.length - 1)]);
      state.unpaid += 1;
      const challenge =
        options.swapAfter !== undefined && state.unpaid > options.swapAfter
          ? altHeader
          : header;
      return new Response(null, {
        status: 402,
        headers: { "www-authenticate": challenge },
      });
    }
    if (options.losePaid && state.paid === 0 && method === "POST") {
      state.paid += 1;
      throw new Error("lost response");
    }
    state.paid += 1;
    if (method === "POST")
      return json({
        execution_id: executionId,
        state: "QUERY_STATE_COMPLETED",
      });
    if (String(url).includes("/status")) {
      statusIndex += 1;
      return json(statuses[Math.min(statusIndex - 1, statuses.length - 1)]);
    }
    pageIndex += 1;
    return json(pages[Math.min(pageIndex - 1, pages.length - 1)]);
  };
  const rpc = async ({ method, params }) => {
    if (
      method === "eth_sendRawTransaction" ||
      method === "eth_sendTransaction"
    ) {
      state.sends.push(method);
      throw new Error("refusing to broadcast");
    }
    if (method === "eth_chainId") return "0x1079";
    if (method === "eth_getTransactionCount") return "0x0";
    if (method === "eth_estimateGas") return "0x186a0";
    if (method === "eth_gasPrice") return options.gasPrice ?? "0x1";
    if (method === "eth_maxPriorityFeePerGas")
      return options.priorityFee ?? "0x1";
    if (method === "eth_getBalance") return "0x0";
    if (method === "eth_blockNumber") return "0x1";
    if (method === "eth_getBlockByNumber")
      return {
        baseFeePerGas: options.baseFee ?? "0x1",
        gasLimit: "0x1c9c380",
        number: "0x1",
        timestamp: "0x1",
      };
    if (method === "eth_call") {
      const finalized = options.finalize !== "never" && state.closes > 0;
      const data = params?.[0]?.data;
      const decoded = decodeFunctionData({
        abi: SessionLegacy.Session.Chain.escrowAbi,
        data,
      });
      assert.equal(decoded.functionName, "getChannel");
      return encodeChannel({
        payer: account.address,
        deposit: finalized ? 0n : state.chainDeposit,
        settled: finalized ? state.settled() : 0n,
        finalized,
      });
    }
    if (method === "eth_fillTransaction") throw new Error("fill unavailable");
    throw new Error(`unhandled ${method}`);
  };
  return { account: signer, calls, request, rpc, signs, state, transport };
}

function run(options = {}, extra = {}) {
  const built = world(options);
  let created = 0;
  return {
    ...built,
    created: () => created,
    result: runDunePoolTransfers({
      account: built.account,
      paid: true,
      allowLive: true,
      transport: built.transport,
      rpc: built.rpc,
      sleep: async () => {},
      pollIntervalMs: 0,
      maxPolls: 4,
      cap: extra.cap,
      maxDeposit: extra.maxDeposit,
      createSession: () => {
        created += 1;
      },
      ...extra.run,
    }),
  };
}

function code(error) {
  return describeFailure(error)?.code;
}

test("pool SQL names the USDC pool, the block, and the recorded UTC day", () => {
  const sql = poolTransferSql();
  assert.match(sql, new RegExp(pool));
  assert.match(sql, new RegExp(report.token));
  assert.match(sql, /evt_block_number AS block/);
  assert.match(sql, /2026-11-10 00:00:00/);
  assert.match(sql, /2026-11-11 00:00:00/);
  assert.doesNotMatch(sql, /PRIVATE KEY/i);
  assert.equal(depositAtoms("15"), spendCapAtoms);
  assert.equal(depositAtoms("10"), 10_000_000n);
  assert.throws(
    () => depositAtoms("16"),
    (error) => code(error) === "LIMIT_EXCEEDED",
  );
  assert.equal(dune.createTempoSession, undefined);
  assert.equal(
    approvedPayment.escrow,
    liveRequest.methodDetails.escrowContract,
  );
  assert.equal(liveRequest.methodDetails.sessionProtocol, undefined);
});

test("the unpaid probe cannot carry a payment credential", async () => {
  const seen = [];
  const probe = await probeDunePayment({
    transport: async (url, init) => {
      seen.push({ url, init });
      return new Response(null, {
        status: 402,
        headers: { "www-authenticate": challengeHeader() },
      });
    },
  });
  assert.equal(seen[0].url, duneExecuteUrl);
  assert.equal(seen[0].init.credentials, "omit");
  assert.equal(seen[0].init.redirect, "manual");
  assert.equal(new Headers(seen[0].init.headers).has("authorization"), false);
  assert.equal(JSON.parse(seen[0].init.body).sql, "SELECT 1 AS value");
  assert.equal(probe.method, "tempo");
  assert.equal(probe.intent, "session");
  assert.equal(probe.request.methodDetails.sessionProtocol, undefined);
  assert.equal(probe.request.amount, "4000000");
  await assert.rejects(
    () => probeDunePayment({ transport: { fetch() {}, close() {} } }),
    (error) => code(error) === "PAID_RUN_NOT_AUTHORIZED",
  );
});

test("a paid run requires authorization and an account before any request", async () => {
  let hits = 0;
  const transport = async () => {
    hits += 1;
    throw new Error("should not be called");
  };
  await assert.rejects(
    () => runDunePoolTransfers({ account: { address: pool }, transport }),
    (error) => code(error) === "PAID_RUN_NOT_AUTHORIZED",
  );
  await assert.rejects(
    () => runDunePoolTransfers({ paid: true, transport }),
    (error) => code(error) === "ACCOUNT_REQUIRED",
  );
  await assert.rejects(
    () =>
      runDunePoolTransfers({
        paid: true,
        account: { address: pool },
        transport,
      }),
    (error) => code(error) === "PAID_RUN_NOT_AUTHORIZED",
  );
  assert.equal(hits, 0);
});

test("replays Dune's unpaid challenge through open, poll, results, and close", async () => {
  const built = run({}, { cap: 20_000_000n, maxDeposit: "20" });
  const result = await built.result;
  assert.equal(built.created(), 0);
  assert.equal(built.state.sends.length, 0);
  assert.equal(built.signs.transaction, 1);
  assert.ok(built.signs.typed >= 1);
  assert.equal(result.livePaidRun, true);
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].block, 26381235);
  assert.equal(result.cost.deposit, "10000000");
  assert.equal(result.cost.amount, "8000000");
  assert.equal(result.cost.refund, "2000000");
  const outflow = BigInt(result.cost.deposit) + BigInt(result.cost.fee);
  assert.ok(outflow <= spendCapAtoms);
  assert.equal(
    result.cost.amount,
    (BigInt(result.cost.deposit) - BigInt(result.cost.refund)).toString(),
  );
  assert.ok(result.timing.wallet > 0);
  assert.ok(result.timing.total >= result.timing.wallet);
  assert.equal(result.timing.query + result.timing.wallet, result.timing.total);
  assert.equal(phaseDuration(result, "query"), result.timing.total);
  assert.equal(result.payments[0].receipt.transaction, `0x${"ab".repeat(32)}`);
  assert.ok(built.calls.some((call) => call.url.endsWith("/status")));
  assert.ok(
    built.calls.some((call) =>
      call.url.includes("/results?limit=20000&offset=0"),
    ),
  );
  assert.equal(built.request.methodDetails.sessionProtocol, undefined);
});

test("rejects a wrong chain and an overridden ceiling before signing", async () => {
  const wrongChain = run({
    request: { methodDetails: { chainId: 1 } },
  });
  await assert.rejects(wrongChain.result, (error) => {
    assert.equal(code(error), "PROVIDER_REFUSED");
    assert.equal(describeFailure(error).details.operation, "execute");
    return true;
  });
  assert.equal(wrongChain.signs.transaction, 0);
  assert.equal(wrongChain.signs.typed, 0);
  assert.equal(wrongChain.state.sends.length, 0);

  const raised = run({ request: { suggestedDeposit: "20000000" } });
  await assert.rejects(
    raised.result,
    (error) => code(error) === "LIMIT_EXCEEDED",
  );
  assert.equal(raised.signs.transaction, 0);
  assert.equal(raised.signs.typed, 0);
});

test("stops before paying for another page or a second channel", async () => {
  const pages = run({
    pages: [
      page([transfer()], { next: 1, total: 2 }),
      page([transfer("2000000")], { total: 2 }),
    ],
  });
  await assert.rejects(pages.result, (error) => {
    const described = describeFailure(error);
    assert.equal(described.code, "LIMIT_EXCEEDED");
    assert.equal(described.details.deposit, "10000000");
    assert.equal(described.details.closure, "finalized");
    assert.equal(described.details.refund, "2000000");
    return true;
  });
  const resultUrls = [
    ...new Set(
      pages.calls
        .filter(
          (call) => call.method === "GET" && call.url.includes("/results"),
        )
        .map((call) => call.url),
    ),
  ];
  assert.deepEqual(resultUrls, [
    `https://api.dune.com/api/v1/execution/${executionId}/results?limit=20000&offset=0`,
  ]);
  assert.equal(pages.state.sends.length, 0);

  const jumped = run({
    request: { amount: "2000000" },
    pages: [page([transfer()], { next: 3, total: 4 })],
  });
  await assert.rejects(
    jumped.result,
    (error) => code(error) === "PROVIDER_INVALID_RESPONSE",
  );
  assert.deepEqual(
    [
      ...new Set(
        jumped.calls
          .filter(
            (call) => call.method === "GET" && call.url.includes("/results"),
          )
          .map((call) => call.url),
      ),
    ],
    [
      `https://api.dune.com/api/v1/execution/${executionId}/results?limit=20000&offset=0`,
    ],
  );

  const otherPayee = "0x1111111111111111111111111111111111111111";
  const switched = run({
    payStatus: true,
    swapAfter: 2,
    altRequest: { recipient: otherPayee },
  });
  await assert.rejects(
    switched.result,
    (error) => code(error) === "PROVIDER_REFUSED",
  );
  assert.equal(switched.signs.transaction, 1);
  assert.equal(switched.state.sends.length, 0);
});

test("keeps the journal when a funded response or close receipt is lost", async () => {
  const lost = run({ losePaid: true, finalize: "never", closeMode: "empty" });
  await assert.rejects(lost.result, (error) => {
    const described = describeFailure(error);
    assert.equal(described.code, "PAYMENT_UNCERTAIN");
    assert.equal(described.details.closure, "open");
    assert.equal(described.details.withdrawal, "escrow.withdraw");
    assert.equal(described.details.deposit, "10000000");
    assert.equal(described.details.refund, undefined);
    assert.match(described.details.channelId, /^0x[0-9a-f]{64}$/);
    return true;
  });
  assert.equal(lost.signs.transaction, 1);
  assert.equal(lost.state.sends.length, 0);

  const closed = run({ closeMode: "empty" });
  const result = await closed.result;
  assert.equal(result.cost.deposit, "10000000");
  assert.equal(result.cost.amount, "8000000");
  assert.equal(result.cost.refund, "2000000");
  assert.equal(result.payments[0].receipt, null);
});

test("rejects a receipt that disagrees with the funded channel", async () => {
  const invented = run({ receiptSpent: 0n });
  await assert.rejects(invented.result, (error) => {
    const described = describeFailure(error);
    assert.equal(described.code, "PAYMENT_UNCERTAIN");
    assert.equal(described.details.closure, "conflict");
    assert.equal(described.details.deposit, "10000000");
    assert.equal(described.details.spent, "8000000");
    assert.equal(described.details.refund, "2000000");
    return true;
  });

  const hidden = run({ chainDeposit: 16_000_000n });
  await assert.rejects(hidden.result, (error) => {
    const described = describeFailure(error);
    assert.equal(described.code, "PAYMENT_UNCERTAIN");
    assert.equal(described.details.closure, "conflict");
    assert.equal(described.details.deposit, "16000000");
    return true;
  });
  assert.equal(hidden.state.sends.length, 0);
});

test("requires the execution id, a completed total, and contiguous pages", async () => {
  const wrongId = run({
    pages: [page([transfer()], { id: "01HKZJ2683PHF9Q9PHHQ8FW4Q2" })],
  });
  await assert.rejects(
    wrongId.result,
    (error) =>
      code(error) === "PROVIDER_INVALID_RESPONSE" &&
      describeFailure(error).details.operation === "results",
  );

  const noTotal = run({
    pages: [page([transfer()], { omitTotal: true })],
  });
  await assert.rejects(
    noTotal.result,
    (error) => code(error) === "PROVIDER_INVALID_RESPONSE",
  );

  const continued = run({
    request: { amount: "2000000" },
    pages: [
      page([transfer()], { next: 1, total: 2 }),
      page([transfer("2")], { total: 2 }),
    ],
  });
  const result = await continued.result;
  assert.deepEqual(
    [
      ...new Set(
        continued.calls
          .filter(
            (call) => call.method === "GET" && call.url.includes("/results"),
          )
          .map((call) => call.url),
      ),
    ],
    [
      `https://api.dune.com/api/v1/execution/${executionId}/results?limit=20000&offset=0`,
      `https://api.dune.com/api/v1/execution/${executionId}/results?limit=1&offset=1`,
    ],
  );
  assert.equal(result.rows.length, 2);
  assert.equal(result.cost.deposit, "10000000");
  assert.equal(result.cost.amount, "6000000");
});

test("Tempo fees convert attodollars to TIP-20 atoms inside the ceiling", async () => {
  assert.equal(tempoFeeAtoms(50_000n, 20_000_000_000n), 1_000n);
  assert.equal(tempoFeeAtoms(1n, 1n), 1n);
  assert.equal(tempoFeeAtoms(0n, 20_000_000_000n), 0n);
  assert.equal(tempoFeeAtoms(null, 1n), null);
  const unscaled = 105_000n * 24_000_000_000n;
  assert.ok(unscaled > spendCapAtoms);

  const built = run({
    baseFee: "0x4a817c800",
    priorityFee: "0x0",
  });
  const result = await built.result;
  const fee = BigInt(result.cost.fee);
  assert.ok(fee > 0n);
  assert.ok(fee < 1_000_000n);
  assert.ok(BigInt(result.cost.deposit) + fee <= spendCapAtoms);
});

test("only an explicit authorized rpc can broadcast a raw transaction", async () => {
  const raw = `0x${"ab".repeat(32)}`;
  let calls = 0;
  const blocked = bindTempoRpc(async () => {
    calls += 1;
    return `0x${"11".repeat(32)}`;
  });
  await assert.rejects(
    () => blocked({ method: "eth_sendRawTransaction", params: [raw] }),
    /refusing to broadcast/,
  );
  await assert.rejects(
    () => blocked({ method: "eth_sendTransaction", params: [{}] }),
    /refusing to broadcast/,
  );
  assert.equal(calls, 0);

  const seen = [];
  const explicit = bindTempoRpc(
    async ({ method, params }) => {
      seen.push({ method, params });
      return params[0];
    },
    { broadcast: true },
  );
  assert.equal(
    await explicit({ method: "eth_sendRawTransaction", params: [raw] }),
    raw,
  );
  assert.deepEqual(seen, [{ method: "eth_sendRawTransaction", params: [raw] }]);
  await assert.rejects(
    () => explicit({ method: "eth_sendTransaction", params: [{}] }),
    /refusing to broadcast/,
  );
  assert.equal(seen.length, 1);

  let paidSends = 0;
  const built = world();
  const paidRpc = async (args) => {
    if (args.method === "eth_sendRawTransaction") {
      paidSends += 1;
      return `0x${"11".repeat(32)}`;
    }
    if (args.method === "eth_sendTransaction")
      throw new Error("unsigned send reached the explicit rpc");
    return built.rpc(args);
  };
  const result = await runDunePoolTransfers({
    account: built.account,
    paid: true,
    allowLive: true,
    transport: built.transport,
    rpc: paidRpc,
    sleep: async () => {},
    pollIntervalMs: 0,
    maxPolls: 4,
  });
  assert.equal(result.cost.deposit, "10000000");
  assert.equal(paidSends, 0);
  assert.equal(
    await bindTempoRpc(paidRpc, { broadcast: true })({
      method: "eth_sendRawTransaction",
      params: [raw],
    }),
    `0x${"11".repeat(32)}`,
  );
  assert.equal(paidSends, 1);
});
