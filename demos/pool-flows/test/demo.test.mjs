import { createServer } from "node:http";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp, fileStore } from "../src/server.mjs";
import { createProviders, nansenRows } from "../src/providers.mjs";
import { resolveDay } from "../src/report-scope.mjs";
import { runComparison } from "../public/runner.js";
import { signPayment } from "../public/payments.js";
import {
  batchedPayments,
  fund,
  loadSession,
  newSession,
  saveSession,
  sessionWallet,
  sweep,
} from "../public/session.js";
import { privateKeyToAccount } from "viem/accounts";
import {
  scope,
  decimalAtoms,
  compare,
  compareCounterparties,
  transferCount,
  validateRows,
  validateCounterparties,
  summary,
} from "../public/model.js";
import { replay, verifyWindow } from "../public/verification.js";
import { execute } from "../src/gateway.mjs";
import { failure, describeFailure } from "../src/errors.mjs";
import { account, peers, wallet, listen, close } from "./peers.mjs";

async function fixture(t, options) {
  const directory = await mkdtemp(join(tmpdir(), "pool-flows-"));
  const p = await peers(options);
  const store = fileStore(directory);
  const write = store.save;
  if (options?.failOnPending || options?.failAfterConfirmation)
    store.save = async (run) => {
      if (
        (options.failOnPending && run.pending) ||
        (options.failAfterConfirmation &&
          run.operations.some((o) => o.confirmed))
      )
        throw failure("STATE_UNAVAILABLE");
      await write(run);
    };
  const app = createApp({ providers: createProviders(p), store });
  const base = await listen(app);
  t.after(async () => {
    await close(app);
    await p.close();
    await rm(directory, { recursive: true });
  });
  const request = async (path, body) => {
    const r = await fetch(
      `${base}/${path}`,
      body
        ? {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          }
        : {},
    );
    const v = await r.json();
    if (!r.ok) throw new Error(v.error);
    return v;
  };
  return { ...p, base, store, request };
}

test("real HTTP/MCP adapters complete approvals, pagination, provenance and recording verification", async (t) => {
  const f = await fixture(t);
  let saved;
  const run = await runComparison({
    window: 12,
    payer: account.address,
    request: f.request,
    approve: async () => true,
    sign: (q) =>
      signPayment(wallet(), account.address, q.challenge, q.accepted, q.plan),
    persist: (r) => {
      saved = structuredClone(r);
    },
    sleep: async () => {},
  });
  assert.equal(run.status, "done", run.error);
  assert.equal(saved.pending, null);
  assert.equal(run.providers.nansen.pages, 3);
  assert.equal(run.providers.testril.rows.length, 292);
  assert.equal(
    compare(run.providers.testril.rows, run.providers.nansen.rows).matches,
    true,
  );
  // Production answers provenance for free; the peer does the same.
  assert.ok(
    !run.providers.testril.payments.some((p) => p.phase === "provenance"),
  );
  assert.ok(run.providers.testril.payments.every((p) => p.confirmed));
  assert.equal(
    run.providers.testril.payments.reduce(
      (n, p) => n + BigInt(p.depositAmount),
      0n,
    ),
    10000n,
  );
  assert.doesNotMatch(
    JSON.stringify(run),
    /signature|PAYMENT-SIGNATURE|channelConfig/,
  );
  const evidence = JSON.parse(
    await readFile(
      new URL("../verification/evidence/evidence.json", import.meta.url),
    ),
  );
  const checked = await verifyWindow(
    {
      scope: run.scope,
      rows: run.providers.testril.rows,
      provenance: run.providers.testril.provenance,
    },
    replay(evidence),
  );
  assert.equal(checked.transfers, 292);
  assert.equal(checked.counterparties.length, 93);
});

test("daily totals compare paginated summaries without buying either provider's ledger", async (t) => {
  const f = await fixture(t, { counterpartyPageSize: 50 });
  const run = await runComparison({
    window: "2026-11-09",
    method: "totals",
    payer: account.address,
    request: f.request,
    approve: async () => true,
    sign: (q) =>
      signPayment(wallet(), account.address, q.challenge, q.accepted, q.plan),
    persist: () => {},
    sleep: async () => {},
  });
  assert.equal(run.status, "done", run.error);
  assert.equal(run.scope.function_slug, "erc20.wallet_counterparties");
  const testril = run.providers.testril,
    nansen = run.providers.nansen;
  assert.equal(transferCount(testril.rows, "totals"), "292");
  assert.equal(nansen.pages, 2);
  assert.equal(
    compareCounterparties(testril.rows, nansen.rows).amountsMatch,
    true,
  );
  assert.equal(
    f.calls.filter((r) => r.provider === "nansen" && r.name === "transactions")
      .length,
    0,
  );
  const binding = f.calls.find(
    (r) => r.name === "bind" && r.args.params.by === "day",
  );
  assert.deepEqual(binding.args.params, {
    dependency: { wallet: run.scope.wallet, tokens: [run.scope.token] },
    by: "day",
  });
  // The free day lookup asks provenance on the erc20.wallet_transfers binding.
  const lookups = f.calls.filter(
    (r) =>
      r.name === "provenance" &&
      r.args.bound_function_id === testril.sourceProvenance.bound_function_id &&
      r.args.from_block === undefined,
  );
  assert.ok(lookups.length > 0);
  assert.equal(
    testril.provenance.sources[0].bound_function_id,
    testril.sourceProvenance.bound_function_id,
  );
  // Production answers provenance for free; the peer does the same.
  assert.ok(
    testril.payments.filter((p) => p.phase === "provenance").length === 0,
  );
  assert.doesNotMatch(JSON.stringify(run), /signature|channelConfig/);
  const durable = await f.store.load(run.id);
  assert.equal(durable.method, "totals");
  await assert.rejects(
    f.request(`api/runs/${run.id}/step`, {
      action: "transactions",
      page: 1,
      id: crypto.randomUUID(),
    }),
  );
});

test("daily summaries stop on repeated counterparties and disclose unavailable token amounts", async (t) => {
  for (const duplicate of [false, true]) {
    const f = await fixture(t, {
      counterpartyPageSize: 50,
      duplicateCounterparty: duplicate,
      missingTokenAmounts: true,
    });
    const run = await runComparison({
      window: "2026-11-09",
      method: "totals",
      payer: account.address,
      request: f.request,
      approve: async () => true,
      sign: (q) =>
        signPayment(wallet(), account.address, q.challenge, q.accepted, q.plan),
      persist: () => {},
      sleep: async () => {},
    });
    assert.equal(run.status, duplicate ? "stopped" : "done", run.error);
    if (!duplicate) {
      const result = compareCounterparties(
        run.providers.testril.rows,
        run.providers.nansen.rows,
      );
      assert.equal(result.countsMatch, true);
      assert.equal(result.amountsMatch, null);
    }
  }
});

test("a daily provenance reference to another source stops before Nansen and retains its confirmed purchase", async (t) => {
  const f = await fixture(t, { invalidDailySource: true });
  const run = await runComparison({
    window: "2026-11-09",
    method: "totals",
    payer: account.address,
    request: f.request,
    approve: async () => true,
    sign: (q) =>
      signPayment(wallet(), account.address, q.challenge, q.accepted, q.plan),
    persist: () => {},
    sleep: async () => {},
  });
  assert.equal(run.status, "stopped");
  assert.equal(run.pending, null);
  assert.equal(f.calls.filter((r) => r.provider === "nansen").length, 0);
  const saved = await f.store.load(run.id);
  assert.equal(saved.stopped, true);
  assert.ok(saved.operations.some((o) => o.action === "read" && o.confirmed));
});

test("PR 386 directions preserve event identity and self-transfers count once without moving amounts", () => {
  const report = scope("day");
  const peer = "0x1111111111111111111111111111111111111111";
  const seed = {
    token: report.token,
    tx: `0x${"aa".repeat(32)}`,
    block: report.from_block,
    value: "7",
  };
  const rows = validateRows(
    ["in", "out", "self"].map((direction, i) => ({
      ...seed,
      direction,
      counterparty: direction === "self" ? report.wallet : peer,
      log_index: String(i),
    })),
    report,
    "testril",
  );
  const result = summary(rows);
  assert.equal(result.transfers, 3);
  assert.equal(result.incoming, "7");
  assert.equal(result.outgoing, "7");
  assert.equal(
    result.counterparties.find((r) => r.address === report.wallet).incoming,
    "0",
  );
  assert.throws(() =>
    validateRows(
      [{ ...seed, log_index: "1", direction: "self", counterparty: peer }],
      report,
      "testril",
    ),
  );
  const valid = {
    token: report.token,
    day: "2026-11-10",
    counterparty: peer,
    transfers: "2",
    received: "7",
    sent: "7",
  };
  for (const bad of [
    { ...valid, day: "2026-11-09" },
    { ...valid, transfers: "0" },
    { ...valid, sent: "-1" },
    { ...valid, counterparty: report.wallet },
  ])
    assert.throws(() => validateCounterparties([bad], report));
  assert.throws(() => validateCounterparties([valid, valid], report));
});

test("both recorded hours replay real source evidence and reject an edited amount", async () => {
  const evidence = JSON.parse(
    await readFile(
      new URL("../verification/evidence/evidence.json", import.meta.url),
    ),
  );
  for (const [h, count] of [
    [12, 292],
    [13, 503],
  ]) {
    const run = JSON.parse(
      await readFile(new URL(`../recordings/hour-${h}.json`, import.meta.url)),
    );
    const input = {
      scope: run.scope,
      rows: run.providers.testril.rows,
      provenance: run.providers.testril.provenance,
    };
    assert.equal(
      (await verifyWindow(input, replay(evidence))).transfers,
      count,
    );
    input.rows[0].value = (BigInt(input.rows[0].value) + 1n).toString();
    await assert.rejects(
      verifyWindow(input, replay(evidence)),
      /Transfer differs/,
    );
  }
});

test("Nansen decimal parsing retains original digits and repeated transfer legs", () => {
  assert.equal(decimalAtoms("9.000000000000001e9"), "9000000000000001");
  assert.throws(() => decimalAtoms("0.0000001"), /six decimal/);
  const tx = "0x" + "a".repeat(64),
    to = "0x" + "b".repeat(40),
    report = scope();
  const text = `{"pagination":{"page":1,"per_page":100,"is_last_page":true},"data":[{"chain":"ethereum","block_timestamp":"2026-11-10T12:01:00","transaction_hash":"${tx}","tokens_sent":[{"token_address":"${report.token}","from_address":"${report.wallet}","to_address":"${to}","token_amount":-9000000000.000001},{"token_address":"${report.token}","from_address":"${report.wallet}","to_address":"${to}","token_amount":-9000000000.000001}],"tokens_received":[]}]}`;
  const result = nansenRows(text, report);
  assert.equal(result.rows.length, 2);
  assert.equal(result.rows[0].value, "9000000000000001");
  assert.equal(summary(result.rows).outgoing, "18000000000000002");
});

test("cancel and unusable browser storage prevent any signature submission", async (t) => {
  for (const badStorage of [false, true]) {
    const f = await fixture(t);
    let signatures = 0;
    const run = await runComparison({
      window: 12,
      payer: account.address,
      request: f.request,
      approve: async () => false,
      sign: () => {
        signatures++;
      },
      persist: () => {
        if (badStorage) throw new Error("quota");
      },
    });
    assert.notEqual(run.status, "done");
    assert.equal(signatures, 0);
    assert.equal(f.calls.filter((x) => x.paid).length, 0);
  }
});

test("missing receipt stops with durable uncertainty and cannot buy another page", async (t) => {
  const f = await fixture(t, { omitReceipt: true });
  const run = await runComparison({
    window: 12,
    payer: account.address,
    request: f.request,
    approve: async () => true,
    sign: (q) =>
      signPayment(wallet(), account.address, q.challenge, q.accepted, q.plan),
    persist: () => {},
  });
  assert.equal(run.status, "stopped");
  assert.ok(run.pending);
  const state = await f.store.load(run.id);
  assert.equal(state.stopped, true);
  assert.ok(state.pending);
  await assert.rejects(
    f.request(`api/runs/${run.id}/step`, {
      action: "transactions",
      page: 1,
      id: crypto.randomUUID(),
    }),
  );
  assert.equal(f.calls.filter((x) => x.paid).length, 1);
});

test("lost browser response retains evidence without automatically resubmitting", async (t) => {
  const f = await fixture(t);
  let lost = false;
  const request = async (path, body) => {
    const r = await f.request(path, body);
    if (body?.payment && !lost) {
      lost = true;
      throw new Error("connection lost");
    }
    return r;
  };
  const run = await runComparison({
    window: 12,
    payer: account.address,
    request,
    approve: async () => true,
    sign: (q) =>
      signPayment(wallet(), account.address, q.challenge, q.accepted, q.plan),
    persist: () => {},
  });
  assert.equal(run.status, "stopped");
  assert.equal(run.pending, null);
  assert.equal(f.calls.filter((x) => x.paid).length, 1);
  assert.equal(run.providers.testril.payments[0].confirmed, true);
});

test("wrong network, extra parameters and cross-origin requests cannot authorize a purchase", async (t) => {
  const f = await fixture(t, { network: "eip155:84532" });
  let signed = false;
  const run = await runComparison({
    window: 12,
    payer: account.address,
    request: f.request,
    approve: async () => true,
    sign: () => {
      signed = true;
    },
    persist: () => {},
  });
  assert.equal(run.status, "stopped");
  assert.equal(signed, false);
  const bad = await fetch(f.base + "/api/runs", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: "https://elsewhere.invalid",
    },
    body: JSON.stringify({ payer: account.address, window: 12 }),
  });
  assert.equal(bad.status, 400);
  await assert.rejects(
    f.request("api/runs", {
      payer: account.address,
      window: 12,
      sql: "anything",
    }),
  );
});

test("failure identity survives wording changes and rejects forged or hostile objects", () => {
  const e = failure("PROVIDER_REFUSED", {
    provider: "testril",
    operation: "bind",
  });
  e.message = "A different explanation";
  assert.equal(describeFailure(e).code, "PROVIDER_REFUSED");
  assert.equal(describeFailure({ code: "PROVIDER_REFUSED" }), undefined);
  assert.equal(
    describeFailure(
      new Proxy(
        {},
        {
          get() {
            throw new Error("private key");
          },
        },
      ),
    ),
    undefined,
  );
});

test("state failures before submission prevent spending; failures after confirmation preserve the prior intent", async (t) => {
  for (const failOnPending of [true, false]) {
    const f = await fixture(t, {
      failOnPending,
      failAfterConfirmation: !failOnPending,
    });
    const run = await runComparison({
      window: 12,
      payer: account.address,
      request: f.request,
      approve: async () => true,
      sign: (q) =>
        signPayment(wallet(), account.address, q.challenge, q.accepted, q.plan),
      persist: () => {},
    });
    assert.equal(run.status, "stopped");
    assert.equal(f.calls.filter((r) => r.paid).length, failOnPending ? 0 : 1);
    const durable = await f.store.load(run.id);
    assert.equal(Boolean(durable.pending), !failOnPending);
  }
});

test("duplicate concurrent paid requests are not executed twice", async (t) => {
  const f = await fixture(t);
  const { id } = await f.request("api/runs", {
    payer: account.address,
    window: 12,
  });
  const action = (name) =>
    f.request(`api/runs/${id}/step`, { action: name, id: crypto.randomUUID() });
  await action("bind");
  const quote = await action("materialize");
  const payment = await signPayment(
    wallet(),
    account.address,
    quote.challenge,
    quote.accepted,
    quote.plan,
  );
  const body = { action: "materialize", id: crypto.randomUUID(), payment };
  const replies = await Promise.allSettled([
    f.request(`api/runs/${id}/step`, body),
    f.request(`api/runs/${id}/step`, body),
  ]);
  assert.equal(replies.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(f.calls.filter((r) => r.paid).length, 1);
});

test("a real result mismatch is retained rather than forced into agreement", async (t) => {
  const f = await fixture(t, { mismatch: true });
  const run = await runComparison({
    window: 12,
    payer: account.address,
    request: f.request,
    approve: async () => true,
    sign: (q) =>
      signPayment(wallet(), account.address, q.challenge, q.accepted, q.plan),
    persist: () => {},
    sleep: async () => {},
  });
  assert.equal(run.status, "done");
  assert.equal(
    compare(run.providers.testril.rows, run.providers.nansen.rows).matches,
    false,
  );
});

test("Nansen redirects are returned without forwarding payment credentials to another endpoint", async (t) => {
  let redirected = 0;
  const destination = createServer((_req, res) => {
    redirected++;
    res.end("{}");
  });
  const destinationUrl = await listen(destination);
  const source = createServer((_req, res) => {
    res.writeHead(307, { Location: destinationUrl });
    res.end();
  });
  const sourceUrl = await listen(source);
  t.after(async () => {
    await close(source);
    await close(destination);
  });
  const result = await createProviders({ nansenUrl: sourceUrl }).nansen(12, 1, {
    accepted: "test authorization",
  });
  assert.equal(result.status, 307);
  assert.equal(redirected, 0);
});

test("an explicit MCP binding refusal retains its domain code and supported reason", async (t) => {
  const f = await fixture(t, { bindingRefusal: true });
  const { id } = await f.request("api/runs", {
    payer: account.address,
    window: 12,
  });
  const response = await fetch(`${f.base}/api/runs/${id}/step`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "bind", id: crypto.randomUUID() }),
  });
  assert.equal(response.status, 503);
  assert.equal((await response.json()).code, "TESTRIL_BINDING_REJECTED");
  assert.equal(f.calls.filter((c) => c.paid).length, 0);
});

test("a full-day report passes both HTTP adapters and completes more than twenty paid pages", async (t) => {
  const f = await fixture(t, { dailyTransactions: 6101 });
  const run = await runComparison({
    window: "day",
    payer: account.address,
    request: f.request,
    approve: async () => true,
    sign: (q) =>
      signPayment(wallet(), account.address, q.challenge, q.accepted, q.plan),
    persist: () => {},
    sleep: async () => {},
  });
  assert.equal(run.status, "done", run.error);
  assert.equal(run.scope.from_time, "2026-11-10T00:00:00Z");
  assert.equal(run.scope.to_time, "2026-11-11T00:00:00Z");
  assert.equal(run.scope.from_block, 26380784);
  assert.equal(run.scope.to_block, 26387957);
  assert.equal(run.providers.nansen.pages, 62);
  assert.equal(run.providers.testril.rows.length, 6101);
  assert.equal(
    compare(run.providers.testril.rows, run.providers.nansen.rows).matches,
    true,
  );
  const reads = f.calls.filter(
    (c) =>
      c.provider === "testril" &&
      ["read", "materialize", "provenance"].includes(c.name),
  );
  assert.ok(reads.length > 3);
  assert.ok(
    reads.every(
      (c) =>
        c.args.from_time === run.scope.from_time &&
        c.args.to_time === run.scope.to_time,
    ),
  );
  const pages = f.calls.filter((c) => c.provider === "nansen");
  assert.ok(pages.length >= 62);
  assert.ok(
    pages.every(
      (c) =>
        c.body.date.from === run.scope.from_time &&
        c.body.date.to === "2026-11-10T23:59:59Z",
    ),
  );
  assert.equal(
    run.providers.nansen.payments.reduce((n, p) => n + BigInt(p.amount), 0n),
    620000n,
  );
});

test("the previous hourly API cannot replay an old paid journal after the scope upgrade", async () => {
  const old = { hour: 12, payer: account.address, operations: [] };
  await assert.rejects(
    execute(
      old,
      { action: "bind", id: crypto.randomUUID() },
      {
        providers: { testril: () => assert.fail("Old journal executed") },
        persist: () => assert.fail("Old journal changed"),
      },
    ),
    (error) => describeFailure(error)?.code === "RUN_STOPPED",
  );
  assert.deepEqual(old, { hour: 12, payer: account.address, operations: [] });
});

test("selected UTC days resolve different blocks and reach both paid data adapters unchanged", async (t) => {
  const ranges = [];
  for (const date of ["2026-11-09", "2026-11-10"]) {
    const f = await fixture(t);
    const run = await runComparison({
      window: date,
      payer: account.address,
      request: f.request,
      approve: async () => true,
      sign: (q) =>
        signPayment(wallet(), account.address, q.challenge, q.accepted, q.plan),
      persist: () => {},
      sleep: async () => {},
    });
    assert.equal(run.status, "done", run.error);
    assert.equal(run.scope.window, date);
    assert.equal(run.scope.from_time, `${date}T00:00:00Z`);
    assert.equal(run.scope.to_block - run.scope.from_block, 7173);
    assert.equal(run.providers.testril.rows.length, 292);
    assert.equal(
      compare(run.providers.testril.rows, run.providers.nansen.rows).matches,
      true,
    );
    assert.ok(
      f.calls
        .filter((c) => c.provider === "nansen")
        .every(
          (c) =>
            c.body.date.from === run.scope.from_time &&
            c.body.date.to === `${date}T23:59:59Z`,
        ),
    );
    assert.ok(
      f.calls
        .filter((c) => c.provider === "testril" && c.name === "read")
        .every(
          (c) =>
            c.args.from_time === run.scope.from_time &&
            c.args.to_time === run.scope.to_time,
        ),
    );
    // The day boundaries come from Testril, not from an Ethereum node.
    assert.equal(f.rpcCalls.length, 0);
    assert.ok(
      f.calls.some(
        (c) =>
          c.provider === "testril" &&
          c.name === "read" &&
          !c.paid &&
          c.args.from_time === run.scope.from_time,
      ),
    );
    const stored = await f.store.load(run.id);
    const { bound_function_id, ...report } = run.scope;
    assert.equal(bound_function_id, stored.bound);
    assert.deepEqual(stored.report, report);
    ranges.push(run.scope.from_block);
  }
  assert.equal(ranges[1] - ranges[0], 7173);
});

test("bad dates are rejected before any node lookup or purchase", async (t) => {
  const f = await fixture(t);
  for (const date of [
    undefined,
    null,
    "2026-02-31",
    "2099-01-01",
    "2026-11-10T12:00:00Z",
    "2010-01-01",
  ]) {
    const r = await fetch(`${f.base}/api/runs`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ payer: account.address, window: date }),
    });
    assert.equal(r.status, 400);
    assert.equal((await r.json()).code, "INVALID_REQUEST");
  }
  assert.equal(f.rpcCalls.length, 0);
  assert.equal(f.calls.length, 0);
});

test("a Testril day lookup failure stops before signing or data purchases", async (t) => {
  const f = await fixture(t, { bindingRefusal: true });
  let signatures = 0;
  const run = await runComparison({
    window: "2026-11-09",
    payer: account.address,
    request: f.request,
    approve: () => assert.fail("Unexpected purchase approval"),
    sign: () => {
      signatures++;
    },
    persist: () => {},
  });
  assert.equal(run.status, "stopped");
  assert.equal(run.pending, null);
  assert.equal(run.id, null);
  assert.match(run.error, /No data purchases were submitted/);
  assert.equal(signatures, 0);
  assert.equal(f.calls.filter((c) => c.paid).length, 0);
  const response = await fetch(`${f.base}/api/runs`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ payer: account.address, window: "2026-11-09" }),
  });
  assert.equal(response.status, 503);
  assert.equal((await response.json()).code, "SCOPE_UNAVAILABLE");
});

const memory = () => {
  const values = new Map();
  return {
    getItem: (k) => values.get(k) ?? null,
    setItem: (k, v) => values.set(k, v),
    removeItem: (k) => values.delete(k),
  };
};
const funded = () =>
  wallet({ balances: { [account.address.toLowerCase()]: 1000000n } });

test("Nansen pages are paid from one funded temporary key and the rest is returned", async (t) => {
  const f = await fixture(t, { dailyTransactions: 6101 });
  const w = funded(),
    storage = memory(),
    saved = newSession(account.address);
  const fundingAsks = [];
  const approved = [];
  const run = await runComparison({
    window: "day",
    payer: account.address,
    request: f.request,
    session: batchedPayments({
      wallet: w,
      saved,
      sleep: async () => {},
      remember: (value) => saveSession(value, storage),
      confirmFunding: async (ask) => {
        fundingAsks.push(ask);
        return true;
      },
    }),
    approve: async (q) => {
      approved.push(q.provider);
      return true;
    },
    sign: (q) =>
      signPayment(w, account.address, q.challenge, q.accepted, q.plan),
    persist: () => {},
    sleep: async () => {},
  });
  assert.equal(run.status, "done", run.error);
  assert.equal(run.providers.nansen.pages, 62);
  // One funding approval covers 62 pages plus one spare; Nansen never reaches the wallet again.
  assert.deepEqual(fundingAsks, [{ budget: 630000n, top: 630000n, calls: 63 }]);
  assert.ok(!approved.includes("nansen"));
  assert.equal(w.sent.length, 1);
  assert.equal(f.nansenPayers.length, 62);
  assert.ok(f.nansenPayers.every((p) => p === saved.address));
  assert.ok(run.providers.nansen.payments.every((p) => p.via === "session"));
  assert.equal(run.sessionPayer, saved.address);
  assert.equal(
    run.providers.nansen.payments.reduce((n, p) => n + BigInt(p.amount), 0n),
    620000n,
  );
  w.balances[saved.address.toLowerCase()] -= 620000n; // what Nansen settled
  assert.equal(w.balances[saved.address.toLowerCase()], 10000n);
  const returned = await sweep(w, loadSession(storage), async () => {});
  assert.equal(returned.value, "10000");
  assert.match(returned.hash, /^0x[0-9a-f]{64}$/);
  assert.equal(w.balances[saved.address.toLowerCase()], 0n);
  assert.equal(w.balances[account.address.toLowerCase()], 380000n);
  assert.doesNotMatch(
    JSON.stringify(run),
    /signature|PAYMENT-SIGNATURE|channelConfig|privateKey/,
  );
});

test("declining or failing the funding approval falls back to one wallet approval per Nansen page", async (t) => {
  for (const mode of ["declined", "rejected"]) {
    const f = await fixture(t);
    const w = funded();
    const failing = wallet({
      balances: { [account.address.toLowerCase()]: 1000000n },
      rejectSend: mode === "rejected",
    });
    const saved = newSession(account.address);
    const approved = [];
    const run = await runComparison({
      window: 12,
      payer: account.address,
      request: f.request,
      session: batchedPayments({
        wallet: failing,
        saved,
        sleep: async () => {},
        remember: () => {},
        confirmFunding: async () => mode === "rejected",
      }),
      approve: async (q) => {
        approved.push(q.provider);
        return true;
      },
      sign: (q) =>
        signPayment(w, account.address, q.challenge, q.accepted, q.plan),
      persist: () => {},
      sleep: async () => {},
    });
    assert.equal(run.status, "done", run.error);
    assert.equal(approved.filter((p) => p === "nansen").length, 3, mode);
    assert.ok(f.nansenPayers.every((p) => p === account.address));
    assert.equal(failing.sent.length, 0);
    assert.ok(run.providers.nansen.payments.every((p) => !p.via));
  }
});

test("a temporary key signs only USDC authorizations and funding checks the on-chain result", async () => {
  const saved = newSession(account.address);
  const key = sessionWallet(wallet(), saved);
  assert.deepEqual(await key.request({ method: "eth_accounts" }), [
    saved.address,
  ]);
  await assert.rejects(async () =>
    key.request({ method: "eth_sendTransaction", params: [{}] }),
  );
  await assert.rejects(async () =>
    key.request({
      method: "eth_signTypedData_v4",
      params: [account.address, "{}"],
    }),
  );
  const w = funded();
  await fund(w, saved, "250000", async () => {});
  assert.equal(w.balances[saved.address.toLowerCase()], 250000n);
  assert.match(w.sent[0].data, /^0xa9059cbb/);
  const lost = wallet({ rejectSend: true });
  await assert.rejects(() => fund(lost, saved, "1", async () => {}));
  // Nothing left: no transaction is sent and no hash is returned.
  assert.deepEqual(await sweep(w, newSession(account.address)), {
    value: "0",
    hash: null,
  });
  // A reverted return carries its hash; an unconfirmed one is marked pending.
  const stuck = newSession(account.address);
  const reverted = funded();
  reverted.balances[stuck.address.toLowerCase()] = 5n;
  reverted.receipt = { status: "0x0" };
  await assert.rejects(
    () => sweep(reverted, stuck, async () => {}),
    (error) => /^0x[0-9a-f]{64}$/.test(error.hash) && !error.pending,
  );
  reverted.receipt = null;
  reverted.balances[stuck.address.toLowerCase()] = 5n;
  await assert.rejects(
    () => sweep(reverted, stuck, async () => {}),
    (error) => error.pending && /^0x[0-9a-f]{64}$/.test(error.hash),
  );
});

test("a payment from an address the run did not name is not forwarded to Nansen", async (t) => {
  const f = await fixture(t);
  const session = privateKeyToAccount(`0x${"0".repeat(62)}22`),
    other = privateKeyToAccount(`0x${"0".repeat(62)}33`);
  await assert.rejects(
    f.request("api/runs", {
      payer: account.address,
      window: 12,
      sessionPayer: "not an address",
    }),
  );
  const { id } = await f.request("api/runs", {
    payer: account.address,
    window: 12,
    sessionPayer: session.address,
  });
  const body = { action: "transactions", id: crypto.randomUUID(), page: 1 };
  const quote = await f.request(`api/runs/${id}/step`, body);
  const sign = (who) =>
    signPayment(
      sessionWallet(wallet(), {
        privateKey: `0x${"0".repeat(62)}${who === session ? "22" : "33"}`,
      }),
      who.address,
      quote.challenge,
      quote.accepted,
      quote.plan,
    );
  await assert.rejects(
    f.request(`api/runs/${id}/step`, { ...body, payment: await sign(other) }),
  );
  assert.equal(f.calls.filter((c) => c.paid).length, 0);
  const paid = await f.request(`api/runs/${id}/step`, {
    ...body,
    payment: await sign(session),
  });
  assert.equal(paid.payment.confirmed, true);
});

test("signed payments that fail quote checks are rejected with a distinct reason and are not forwarded", async (t) => {
  const f = await fixture(t);
  const session = privateKeyToAccount(`0x${"0".repeat(62)}22`);
  const logs = [];
  const previous = console.error;
  console.error = (value) => logs.push(value);
  t.after(() => {
    console.error = previous;
  });
  async function quotedRun() {
    const { id } = await f.request("api/runs", {
      payer: account.address,
      window: 12,
      sessionPayer: session.address,
    });
    const body = { action: "transactions", id: crypto.randomUUID(), page: 1 };
    const quote = await f.request(`api/runs/${id}/step`, body);
    return { id, body, quote };
  }
  const sign = (quote, accepted = quote.accepted) =>
    signPayment(
      sessionWallet(wallet(), {
        privateKey: `0x${"0".repeat(62)}22`,
      }),
      session.address,
      quote.challenge,
      accepted,
      quote.plan,
    );
  async function step(id, body) {
    const response = await fetch(`${f.base}/api/runs/${id}/step`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  }
  function logged(reason) {
    return logs
      .map((value) => {
        try {
          return JSON.parse(String(value));
        } catch {
          return null;
        }
      })
      .find((row) => row?.reason === reason);
  }

  const missing = await quotedRun();
  const unpaid = await f.request("api/runs", {
    payer: account.address,
    window: 12,
    sessionPayer: session.address,
  });
  const noQuote = await step(unpaid.id, {
    action: "transactions",
    id: crypto.randomUUID(),
    page: 1,
    payment: await sign(missing.quote),
  });
  assert.equal(noQuote.status, 400);
  assert.equal(noQuote.body.code, "PAYMENT_QUOTE_MISSING");
  assert.equal(
    noQuote.body.error,
    "This payment does not match a stored quote.",
  );
  assert.equal(logged("PAYMENT_QUOTE_MISSING").run, unpaid.id);

  const wrongPage = await quotedRun();
  const page = await step(wrongPage.id, {
    ...wrongPage.body,
    id: crypto.randomUUID(),
    page: 2,
    payment: await sign(wrongPage.quote),
  });
  assert.equal(page.status, 400);
  assert.equal(page.body.code, "PAYMENT_QUOTE_ACTION_OR_PAGE");
  assert.equal(
    page.body.error,
    "This payment is for a different action or page than the stored quote.",
  );
  assert.equal(logged("PAYMENT_QUOTE_ACTION_OR_PAGE").run, wrongPage.id);

  const expired = await quotedRun();
  const stored = await f.store.load(expired.id);
  stored.challenge.at = Date.now() - 90001;
  await f.store.save(stored);
  const late = await step(expired.id, {
    ...expired.body,
    payment: await sign(expired.quote),
  });
  assert.equal(late.status, 400);
  assert.equal(late.body.code, "PAYMENT_QUOTE_EXPIRED");
  assert.equal(late.body.error, "The payment quote expired.");
  assert.equal(logged("PAYMENT_QUOTE_EXPIRED").run, expired.id);

  const mismatched = await quotedRun();
  const details = await step(mismatched.id, {
    ...mismatched.body,
    payment: await sign(mismatched.quote, {
      ...mismatched.quote.accepted,
      amount: "99999",
    }),
  });
  assert.equal(details.status, 400);
  assert.equal(details.body.code, "PAYMENT_QUOTE_DETAILS");
  assert.equal(
    details.body.error,
    "The payment details do not match the stored quote.",
  );
  const detailLog = logged("PAYMENT_QUOTE_DETAILS");
  assert.equal(detailLog.run, mismatched.id);
  assert.deepEqual(detailLog.differed, ["amount"]);
  assert.doesNotMatch(JSON.stringify(logs), /signature|privateKey|payload/);

  const signed = await quotedRun();
  const other = privateKeyToAccount(`0x${"0".repeat(62)}33`);
  const foreign = await step(signed.id, {
    ...signed.body,
    payment: await signPayment(
      sessionWallet(wallet(), { privateKey: `0x${"0".repeat(62)}33` }),
      other.address,
      signed.quote.challenge,
      signed.quote.accepted,
      signed.quote.plan,
    ),
  });
  assert.equal(foreign.status, 400);
  assert.equal(foreign.body.code, "PAYMENT_SIGNER");
  assert.equal(
    foreign.body.error,
    "The payment was not signed by this run's wallet or temporary key.",
  );
  assert.equal(logged("PAYMENT_SIGNER").run, signed.id);

  assert.equal(f.calls.filter((c) => c.paid).length, 0);

  const { id, body, quote } = await quotedRun();
  const paid = await f.request(`api/runs/${id}/step`, {
    ...body,
    payment: await sign(quote),
  });
  assert.equal(paid.payment.confirmed, true);
  assert.equal(f.calls.filter((c) => c.paid).length, 1);
});

test("runComparison surfaces a known payment-rejection reason and keeps payment-check guidance", async (t) => {
  const f = await fixture(t);
  const ref = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const request = async (path, body) => {
    if (body?.payment) {
      const error = new Error("secret provider payload");
      error.code = "PAYMENT_QUOTE_EXPIRED";
      error.ref = ref;
      throw error;
    }
    return f.request(path, body);
  };
  const run = await runComparison({
    window: 12,
    payer: account.address,
    request,
    approve: async () => true,
    sign: (q) =>
      signPayment(wallet(), account.address, q.challenge, q.accepted, q.plan),
    persist: () => {},
    sleep: async () => {},
  });
  assert.equal(run.status, "stopped");
  assert.equal(
    run.error,
    "The payment quote expired. Check any submitted payment before another run. Reference: bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.",
  );
  assert.doesNotMatch(run.error, /secret provider payload/);
  assert.doesNotMatch(run.error, /could not finish/);
});

test("day lookup takes the block boundaries from Testril without paying", async () => {
  const report = {
    chain_id: 1,
    wallet: "0x88e6a0c2ddd26feeb64f039a2c41296fcb3f5640",
    token: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48",
    from_time: "2026-11-09T00:00:00Z",
    to_time: "2026-11-10T00:00:00Z",
  };
  const bound = `sha256:${"ab".repeat(32)}`;
  const calls = [];
  const answer = (read) => async (name, args, payment) => {
    calls.push({ name, args, payment });
    if (name === "bind")
      return { value: { outcome: "success", bound_function_id: bound } };
    return read;
  };
  assert.deepEqual(
    await resolveDay(
      report,
      answer({
        value: {
          outcome: "error",
          kind: "range_unavailable",
          from_block: 26373603,
          to_block: 26380784,
        },
      }),
    ),
    { ...report, from_block: 26373603, to_block: 26380784 },
  );
  assert.deepEqual(
    await resolveDay(
      report,
      answer({
        value: {
          outcome: "success",
          from_block: 26373603,
          to_block: 26380784,
        },
      }),
    ),
    { ...report, from_block: 26373603, to_block: 26380784 },
  );
  assert.deepEqual(
    calls.map((c) => [c.name, c.payment]),
    [
      ["bind", undefined],
      ["provenance", undefined],
      ["bind", undefined],
      ["provenance", undefined],
    ],
  );
  assert.equal(calls[0].args.function_slug, "erc20.wallet_transfers");
  for (const read of [
    { challenge: { x402Version: 2, error: "payment_required" } },
    { value: { outcome: "error", kind: "range_unavailable" } },
    { value: { outcome: "error", kind: "invalid_params" } },
  ])
    await assert.rejects(resolveDay(report, answer(read)), (error) =>
      error.message.includes("block boundaries"),
    );
});
