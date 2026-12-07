import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp, fileStore } from "../src/server.mjs";
import { createProviders } from "../src/providers.mjs";
import { runComparison } from "../public/runner.js";
import { signPayment } from "../public/payments.js";
import { discardPending } from "../public/run-journal.js";
import { account, peers, wallet, listen, close } from "./peers.mjs";

// Two visitors ask for the same unprepared day. The other visitor's payment
// reaches Testril first, so ours is answered with a fresh quote and no receipt.
async function visit(t, options) {
  const directory = await mkdtemp(join(tmpdir(), "pool-flows-refused-"));
  const p = await peers(options);
  const store = fileStore(directory);
  const app = createApp({ providers: createProviders(p), store });
  const base = await listen(app);
  t.after(async () => {
    await close(app);
    await p.close();
    await rm(directory, { recursive: true });
  });
  const request = async (path, body) => {
    const r = await fetch(`${base}/${path}`, {
      ...(body && {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    });
    const v = await r.json();
    if (!r.ok) throw new Error(v.error);
    return v;
  };
  const approvals = [];
  const run = await runComparison({
    window: "2026-11-10",
    payer: account.address,
    request,
    approve: async (quote) => {
      approvals.push(`${quote.action}:${quote.amount}`);
      return true;
    },
    sign: (q) =>
      signPayment(wallet(), account.address, q.challenge, q.accepted, q.plan),
    persist: () => {},
    sleep: async () => {},
  });
  return { ...p, store, run, approvals, stored: await store.load(run.id) };
}
const paid = (f, name) =>
  f.calls.filter((c) => c.provider === "testril" && c.paid && c.name === name);
const jobPolls = (f) =>
  f.calls.filter((c) => c.name === "inspect" && c.args.subject === "job");

test("a refused materialize payment waits for the other visitor's job instead of stopping", async (t) => {
  const f = await visit(t, { refusals: 1, rival: "job" });
  assert.equal(f.run.status, "done", f.run.error);
  assert.equal(f.run.pending, null);
  assert.equal(f.stored.pending, null);
  assert.equal(f.stored.stopped, false);
  assert.equal(paid(f, "materialize").length, 1, "only the refused attempt");
  assert.equal(jobPolls(f).length, 2, "waited for the rival job");
  assert.deepEqual(
    f.run.refusals.map((r) => [r.action, r.amount]),
    [["materialize", "120"]],
  );
  assert.ok(f.run.providers.testril.payments.every((p) => p.confirmed));
  assert.ok(
    f.run.providers.testril.payments.every((p) => p.action !== "materialize"),
  );
  assert.equal(f.run.providers.testril.rows.length, 292);
});

test("a refused payment releases its allowance and settles nothing", async (t) => {
  const f = await visit(t, { refusals: 1, rival: "job" });
  const payments = Object.values(f.run.providers).flatMap((p) => p.payments);
  const settled = payments.reduce((n, p) => n + BigInt(p.amount), 0n);
  const deposited = payments.reduce((n, p) => n + BigInt(p.depositAmount), 0n);
  assert.equal(BigInt(f.stored.charges), settled);
  assert.equal(BigInt(f.stored.deposits), deposited);
  assert.ok(f.stored.operations.some((o) => o.refused && !o.confirmed));
});

test("a refused payment for a day the other visitor finished goes straight to the read", async (t) => {
  const f = await visit(t, { refusals: 1, rival: "covered" });
  assert.equal(f.run.status, "done", f.run.error);
  assert.equal(paid(f, "materialize").length, 1);
  assert.equal(jobPolls(f).length, 0);
  assert.equal(f.run.providers.testril.rows.length, 292);
});

test("when nothing covers the day after a refusal the new quote is shown for approval again", async (t) => {
  const f = await visit(t, { refusals: 1, rival: "none" });
  assert.equal(f.run.status, "done", f.run.error);
  assert.deepEqual(
    f.approvals.filter((a) => a.startsWith("materialize")),
    ["materialize:120", "materialize:120"],
  );
  assert.equal(paid(f, "materialize").length, 2);
  assert.equal(f.run.refusals.length, 1);
});

test("endless refusals stop with a clear message and no lock", async (t) => {
  const f = await visit(t, { refusals: 9, rival: "none" });
  assert.equal(f.run.status, "stopped");
  assert.match(f.run.error, /Other visitors kept changing/);
  assert.equal(f.run.pending, null);
  assert.equal(f.stored.pending, null);
  assert.equal(f.stored.stopped, false);
  assert.equal(paid(f, "materialize").length, 3);
  assert.equal(BigInt(f.stored.charges), 0n);
});

test("any other x402 error after a signature stays uncertain", async (t) => {
  const f = await visit(t, {
    refusals: 1,
    refusalError: "invalid_batch_settlement_evm_cumulative_amount_mismatch",
  });
  assert.equal(f.run.status, "stopped");
  assert.ok(f.run.pending);
  assert.equal(f.stored.stopped, true);
  assert.ok(f.stored.pending);
  assert.equal(f.run.refusals.length, 0);
});

test("a payment_required answer to a read stays uncertain", async (t) => {
  const f = await visit(t, {
    refusals: 1,
    refuseOn: "read",
    refusalError: "payment_required",
  });
  assert.equal(f.run.status, "stopped");
  assert.ok(f.run.pending);
  assert.equal(f.stored.stopped, true);
});

test("a payment_required materialize refusal still re-quotes until production ships the new code", async (t) => {
  const f = await visit(t, {
    refusals: 1,
    rival: "none",
    refusalError: "payment_required",
  });
  assert.equal(f.run.status, "done", f.run.error);
  assert.deepEqual(
    f.approvals.filter((a) => a.startsWith("materialize")),
    ["materialize:120", "materialize:120"],
  );
  assert.equal(paid(f, "materialize").length, 2);
  assert.equal(f.run.refusals.length, 1);
});

test("a job that starts between the coverage check and the read is waited for", async (t) => {
  const f = await visit(t, { raceJob: true });
  assert.equal(f.run.status, "done", f.run.error);
  assert.equal(paid(f, "materialize").length, 0);
  assert.equal(jobPolls(f).length, 2);
  assert.equal(f.run.providers.testril.rows.length, 292);
});

test("discarding an attempt keeps the evidence and unblocks a new run", () => {
  const stuck = {
    id: "run-1",
    method: "transactions",
    status: "stopped",
    pending: { id: "op-1", provider: "testril", action: "materialize" },
    error: "Payment outcome unknown.",
    providers: {},
  };
  const discarded = discardPending(stuck);
  assert.equal(discarded.pending, null);
  assert.equal(discarded.status, "stopped");
  assert.deepEqual(discarded.discardedPending, stuck.pending);
  assert.match(discarded.error, /discarded/);
  assert.notEqual(discarded, stuck);
  assert.ok(stuck.pending, "the original is not changed");
});
