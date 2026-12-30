import { test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.mjs";
import { fetchRows, newRun } from "../src/fetch.mjs";
import { newPress, runPress } from "../src/press.mjs";
import { describeFailure } from "../src/errors.mjs";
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
  const fake = fakeTestril({
    rows: fixtureRows(),
    indexed: newPress().binds.map((bind) => bind.function_slug),
  });
  t.after(() => fake.close());
  const base = await listen(createApp({ testrilUrl: await fake.listen() }), t);
  const wallet = visitorWallet();
  const { binds, run } = newPress(fixtureNow);
  await runPress({
    binds,
    run,
    connect: () => connectVisitor(`${base}/mcp`, wallet),
    pollMs: 1,
  });

  assert.equal(run.state, "done", run.error);
  assert.equal(run.report.checks.ok, true);
  assert.equal(run.report.view.timeline.length, 120);
  assert.ok(BigInt(run.spentAtoms) > 0n);
  assert.deepEqual(wallet.signed, ["ReceiveWithAuthorization"]);
  assert.equal(fake.payments.length, fake.charges.length);
});

test("Testril rejects the retired `swap` parameter and accepts `dependency`", async (t) => {
  const fake = fakeTestril({
    rows: fixtureRows(),
    indexed: newPress().binds.map((bind) => bind.function_slug),
  });
  t.after(() => fake.close());
  const testril = await connectVisitor(await fake.listen());
  t.after(() => testril.close());
  const [, mintsBurns] = newPress().binds;
  const { dependency, by } = mintsBurns.params;
  const fetchOnly = (params) => {
    const bind = { ...mintsBurns, params };
    return fetchRows({
      binds: [bind],
      testril,
      run: newRun([bind]),
      pollMs: 1,
    });
  };

  await fetchOnly({ dependency, by });
  await assert.rejects(fetchOnly({ swap: dependency, by }), (error) => {
    assert.deepEqual(describeFailure(error), {
      code: "TESTRIL_BINDING_REJECTED",
      details: {
        functionSlug: "erc20.wallet_counterparties",
        reason: "invalid_params",
      },
    });
    return true;
  });
});
