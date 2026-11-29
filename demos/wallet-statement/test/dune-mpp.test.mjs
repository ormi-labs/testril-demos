import test from "node:test";
import assert from "node:assert/strict";
import { phaseDuration, scope } from "../public/model.js";
import { describeFailure } from "../src/errors.mjs";
import {
  createTempoSession,
  depositAtoms,
  duneExecuteUrl,
  poolTransferSql,
  probeDunePayment,
  runDunePoolTransfers,
  spendCapAtoms,
} from "../src/dune-mpp.mjs";

const report = scope("day");
const pool = "0x88e6a0c2ddd26feeb64f039a2c41296fcb3f5640";
const other = "0x2222222222222222222222222222222222222222";
const tx = `0x${"11".repeat(32)}`;
const executionId = "01HKZJ2683PHF9Q9PHHQ8FW4Q1";

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}
function transfer(value = "1000000") {
  return { tx, from_address: pool, to_address: other, value };
}
function page(rows, { next, total = rows.length } = {}) {
  return {
    result: { rows, metadata: { total_row_count: total } },
    ...(next === undefined ? {} : { next_offset: next }),
  };
}

function harness(handlers, { closeReceipt, closeError, cumulative } = {}) {
  const calls = [];
  let closes = 0;
  let t = 0;
  const account = {
    address: "0x119Bc9077C0579daAfBe6750756226be9B6e0343",
    async signTypedData() {
      t += 30;
      return "0xsig";
    },
  };
  const session = {
    cumulative: cumulative ?? 0n,
    state: { deposit: "10000000" },
    async fetch(url, init) {
      t += 20;
      await account.signTypedData();
      t += 10;
      calls.push({ url: String(url), body: init?.body ?? null });
      const handler = handlers[calls.length - 1];
      if (!handler) throw new Error("unexpected fetch");
      return handler({ url: String(url), session });
    },
    async close() {
      closes += 1;
      t += 5;
      await account.signTypedData();
      if (closeError) throw closeError;
      return (
        closeReceipt ?? {
          deposit: "10000000",
          refund: "6000000",
          spent: "1",
          txHash: `0x${"ab".repeat(32)}`,
        }
      );
    },
  };
  return {
    account,
    calls,
    now: () => t,
    session,
    closes: () => closes,
    createSession: ({ account: timed }) => {
      session.fetch = async (url, init) => {
        t += 20;
        await timed.signTypedData();
        t += 10;
        calls.push({ url: String(url), body: init?.body ?? null });
        const handler = handlers[calls.length - 1];
        if (typeof handler === "function") return handler({ url, session });
        throw handler;
      };
      session.close = async () => {
        closes += 1;
        t += 5;
        await timed.signTypedData();
        if (closeError) throw closeError;
        return (
          closeReceipt ?? {
            deposit: "10000000",
            refund: "6000000",
            spent: "1",
            txHash: `0x${"ab".repeat(32)}`,
          }
        );
      };
      return session;
    },
  };
}

function run(handlers, options) {
  const built = harness(handlers, options);
  return {
    ...built,
    result: runDunePoolTransfers({
      account: built.account,
      paid: true,
      createSession: built.createSession,
      now: built.now,
      sleep: async () => {},
      pollIntervalMs: 0,
      ...options?.run,
    }),
  };
}

test("pool SQL names the USDC pool and the recorded UTC day", () => {
  const sql = poolTransferSql();
  assert.match(sql, new RegExp(pool));
  assert.match(sql, new RegExp(report.token));
  assert.match(sql, /2026-11-10 00:00:00/);
  assert.match(sql, /2026-11-11 00:00:00/);
  assert.doesNotMatch(sql, /PRIVATE KEY/i);
  assert.equal(depositAtoms("15"), spendCapAtoms);
  assert.equal(depositAtoms("10"), 10_000_000n);
  for (const value of ["15.000001", "0", "16"]) {
    assert.throws(
      () => depositAtoms(value),
      (error) => describeFailure(error).code === "LIMIT_EXCEEDED",
    );
  }
});

test("a mocked session opens, queries, polls, fetches, closes, and prices the refund", async () => {
  const second = transfer("2000000");
  const built = run([
    () => json({ execution_id: executionId }),
    () => json({ state: "QUERY_STATE_PENDING" }),
    () => json({ state: "QUERY_STATE_COMPLETED" }),
    () => json(page([transfer()], { next: 1, total: 2 })),
    () => json(page([second], { total: 2 })),
  ]);
  const result = await built.result;
  assert.equal(built.closes(), 1);
  assert.deepEqual(
    built.calls.map((call) => call.url),
    [
      duneExecuteUrl,
      `https://api.dune.com/api/v1/execution/${executionId}/status`,
      `https://api.dune.com/api/v1/execution/${executionId}/status`,
      `https://api.dune.com/api/v1/execution/${executionId}/results?limit=20000&offset=0`,
      `https://api.dune.com/api/v1/execution/${executionId}/results?limit=20000&offset=1`,
    ],
  );
  assert.match(built.calls[0].body, /erc20_ethereum.evt_transfer/);
  assert.equal(result.rows.length, 2);
  assert.equal(result.rows[1].value, "2000000");
  assert.equal(result.cost.deposit, "10000000");
  assert.equal(result.cost.refund, "6000000");
  assert.equal(result.cost.amount, "4000000");
  assert.equal(
    result.cost.amount,
    (BigInt(result.cost.deposit) - BigInt(result.cost.refund)).toString(),
  );
  assert.equal(result.payments[0].amount, "4000000");
  assert.equal(result.payments[0].depositAmount, "10000000");
  assert.equal(phaseDuration(result, "query"), result.timing.total);
  assert.ok(result.timing.wallet > 0);
  assert.ok(result.timing.total > result.timing.query);
  assert.equal(result.timing.query + result.timing.wallet, result.timing.total);
  assert.equal(result.payments[0].receipt.transaction, `0x${"ab".repeat(32)}`);
});

test("spent-only receipts still cost the deposit minus the refund", async () => {
  const built = run(
    [
      () => json({ execution_id: executionId }),
      () => json({ state: "QUERY_STATE_COMPLETED" }),
      () => json(page([transfer()])),
    ],
    { closeReceipt: { spent: "4000000" } },
  );
  const result = await built.result;
  assert.equal(built.closes(), 1);
  assert.equal(result.cost.deposit, "10000000");
  assert.equal(result.cost.refund, "6000000");
  assert.equal(result.cost.amount, "4000000");
});

test("the session closes when the query fails and when close itself fails", async () => {
  const failed = run([
    () => json({ execution_id: executionId }),
    () => json({ state: "QUERY_STATE_FAILED" }),
  ]);
  await assert.rejects(failed.result, (error) => {
    assert.equal(describeFailure(error).code, "PROVIDER_INVALID_RESPONSE");
    assert.equal(describeFailure(error).details.operation, "status");
    return true;
  });
  assert.equal(failed.closes(), 1);

  const unavailable = run([new Error("socket")]);
  await assert.rejects(
    unavailable.result,
    (error) => describeFailure(error).code === "PROVIDER_UNAVAILABLE",
  );
  assert.equal(unavailable.closes(), 1);

  const uncertain = run(
    [
      () => json({ execution_id: executionId }),
      () => json({ state: "QUERY_STATE_COMPLETED" }),
      () => json(page([transfer()])),
    ],
    { closeError: new Error("close failed") },
  );
  await assert.rejects(uncertain.result, (error) => {
    assert.equal(describeFailure(error).code, "PAYMENT_UNCERTAIN");
    assert.equal(describeFailure(error).details.operation, "close");
    return true;
  });
  assert.equal(uncertain.closes(), 1);
});

test("the spend cap is enforced before a session and after a response", async () => {
  let created = 0;
  await assert.rejects(
    runDunePoolTransfers({
      account: { async signTypedData() {} },
      paid: true,
      maxDeposit: "15.01",
      createSession: () => {
        created += 1;
      },
    }),
    (error) => describeFailure(error).code === "LIMIT_EXCEEDED",
  );
  assert.equal(created, 0);

  await assert.rejects(
    runDunePoolTransfers({
      account: {},
      paid: false,
      createSession: () => {
        created += 1;
      },
    }),
    (error) => describeFailure(error).code === "PAID_RUN_NOT_AUTHORIZED",
  );
  assert.equal(created, 0);

  const over = run([
    ({ session }) => {
      session.cumulative = spendCapAtoms + 1n;
      return json({ execution_id: executionId });
    },
  ]);
  await assert.rejects(
    over.result,
    (error) => describeFailure(error).code === "LIMIT_EXCEEDED",
  );
  assert.equal(over.closes(), 1);

  const overDeposit = run(
    [
      () => json({ execution_id: executionId }),
      () => json({ state: "QUERY_STATE_COMPLETED" }),
      () => json(page([transfer()])),
    ],
    {
      closeReceipt: { deposit: "16000000", refund: "1000000" },
    },
  );
  await assert.rejects(
    overDeposit.result,
    (error) => describeFailure(error).code === "LIMIT_EXCEEDED",
  );
  assert.equal(overDeposit.closes(), 1);
});

test("an unpaid 402 is recognized without opening a session", async () => {
  let opened = 0;
  const probe = await probeDunePayment({
    fetcher: async (url, init) => {
      assert.equal(url, duneExecuteUrl);
      assert.equal(init.method, "POST");
      assert.equal(JSON.parse(init.body).sql, "SELECT 1 AS value");
      return new Response(null, {
        status: 402,
        headers: {
          "www-authenticate": 'Payment method="tempo", intent="session"',
        },
      });
    },
  });
  assert.deepEqual(probe, { status: 402, method: "tempo", intent: "session" });
  const session = await createTempoSession({
    account: { address: "0x119Bc9077C0579daAfBe6750756226be9B6e0343" },
    maxDeposit: "15",
    fetch: async () => {
      opened += 1;
      throw new Error("network");
    },
  });
  assert.equal(typeof session.fetch, "function");
  assert.equal(typeof session.close, "function");
  assert.equal(await session.close(), undefined);
  assert.equal(opened, 0);
});

test("a partial result page is not treated as the ledger", async () => {
  const partial = run([
    () => json({ execution_id: executionId }),
    () => json({ state: "QUERY_STATE_COMPLETED" }),
    () => json(page([transfer()], { total: 2 })),
  ]);
  await assert.rejects(
    partial.result,
    (error) =>
      describeFailure(error).code === "PROVIDER_INVALID_RESPONSE" &&
      describeFailure(error).details.operation === "results",
  );
  assert.equal(partial.closes(), 1);
});
