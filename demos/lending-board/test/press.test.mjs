import { test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.mjs";
import { newPress, runPress } from "../src/press.mjs";
import { fakeTestril } from "./fake-testril.mjs";
import { fixtureNow, fixtureRows } from "./fixture.mjs";
import { connectVisitor, visitorWallet } from "./visitor.mjs";

async function listen(server, t) {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return `http://127.0.0.1:${server.address().port}`;
}

test("a press through the demo's relay ends in the shaped report, its passed cross-check and one wallet signature", async (t) => {
  const { binds, run } = newPress(fixtureNow);
  const fake = fakeTestril({
    rows: fixtureRows(),
    indexed: binds.map((bind) => bind.function_slug),
  });
  t.after(() => fake.close());
  const base = await listen(createApp({ testrilUrl: await fake.listen() }), t);
  const wallet = visitorWallet();
  await runPress({
    binds,
    run,
    connect: () => connectVisitor(`${base}/mcp`, wallet),
    pollMs: 1,
  });

  assert.equal(run.state, "done", run.error);
  assert.equal(run.report.checks.ok, true);
  assert.equal(run.report.view.board[0].symbol, "USDC");
  assert.ok(BigInt(run.spentAtoms) > 0n);
  assert.deepEqual(wallet.signed, ["ReceiveWithAuthorization"]);
  assert.equal(fake.payments.length, fake.charges.length);
});

test("the initial reserve list quote stops a cold run with zero signatures or charges", async (t) => {
  const fake = fakeTestril({ rows: fixtureRows() });
  t.after(() => fake.close());
  const base = await listen(createApp({ testrilUrl: await fake.listen() }), t);
  const wallet = visitorWallet();
  const { binds, run } = newPress(fixtureNow);
  await runPress({
    binds,
    run,
    connect: () => connectVisitor(`${base}/mcp`, wallet),
  });

  assert.equal(run.state, "failed");
  assert.equal(run.failure.code, "LIMIT_EXCEEDED");
  assert.equal(run.spentAtoms, "0");
  assert.deepEqual(wallet.signed, []);
  assert.deepEqual(fake.payments, []);
  assert.deepEqual(fake.charges, []);
  assert.deepEqual(
    fake.calls.map(({ tool }) => tool),
    ["bind", "materialize"],
  );
});
