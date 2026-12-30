import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createApp } from "../src/server.mjs";
import { fetchRows, newRun } from "../src/fetch.mjs";
import { newPress, runPress } from "../src/press.mjs";
import { describeFailure } from "../src/errors.mjs";
import { chargeCap } from "../src/payments.mjs";
import { binds } from "../src/report.mjs";
import { fakeTestril, readAtoms } from "./fake-testril.mjs";
import { fixtureRows } from "./fixture.mjs";
import { connectVisitor, visitorWallet } from "./visitor.mjs";

const indexed = binds.map((bind) => bind.function_slug);

async function listen(server, t) {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return `http://127.0.0.1:${server.address().port}`;
}

test("a press through the demo's relay ends in the recording's report, its passed cross-check and one wallet signature", async (t) => {
  const fake = fakeTestril({ rows: fixtureRows(), indexed, pageSize: 5000 });
  t.after(() => fake.close());
  const base = await listen(createApp({ testrilUrl: await fake.listen() }), t);
  const wallet = visitorWallet();
  const { binds: scope, run } = newPress(Date.now());
  await runPress({
    binds: scope,
    run,
    connect: () => connectVisitor(`${base}/mcp`, wallet),
    pollMs: 1,
  });

  assert.equal(run.state, "done", run.error);
  assert.equal(run.report.checks.ok, true);
  assert.equal(run.report.view.transfers, 19);
  const recording = JSON.parse(
    await readFile(
      new URL("./fixture-recording.json", import.meta.url),
      "utf8",
    ),
  );
  assert.deepEqual(run.report.view, recording.report.view);
  // Sixteen 12-hour transfer reads, four token reads, one 3-hour ETH read, and
  // the 15,552 hourly ETH rows in four pages of 5,000.
  assert.equal(fake.charges.length, 16 + 4 + 1 + 4);
  assert.equal(run.spentAtoms, String(25 * readAtoms));
  assert.equal(run.binds[1].pages, 4);
  assert.ok(BigInt(run.spentAtoms) < chargeCap);
  assert.deepEqual(wallet.signed, ["ReceiveWithAuthorization"]);
  assert.equal(fake.payments.length, fake.charges.length);
  assert.ok(
    fake.calls.every(
      (call) => call.tool !== "bind" || call.args.chain_id === 1,
    ),
  );
});

test("a quote above the payment limit stops the press before any signature", async (t) => {
  const fake = fakeTestril({
    rows: fixtureRows(),
    indexed,
    readQuote: Number(chargeCap) + 1,
  });
  t.after(() => fake.close());
  const wallet = visitorWallet();
  const { binds: scope, run } = newPress();
  await runPress({
    binds: scope,
    run,
    connect: async () => connectVisitor(await fake.listen(), wallet),
    pollMs: 1,
  });
  assert.equal(run.state, "failed");
  assert.equal(run.failure.code, "LIMIT_EXCEEDED");
  assert.deepEqual(wallet.signed, []);
  assert.equal(run.spentAtoms, "0");
});

test("Testril rejects a balance bind without `reads` and accepts the demo's", async (t) => {
  const fake = fakeTestril({ rows: fixtureRows(), indexed });
  t.after(() => fake.close());
  const testril = await connectVisitor(await fake.listen());
  t.after(() => testril.close());
  const bind = binds.find((b) => b.function_slug === "erc20.token_balance");
  const fetchOnly = (params) => {
    const candidate = { ...bind, params };
    return fetchRows({
      binds: [candidate],
      testril,
      run: newRun([candidate]),
      pollMs: 1,
    });
  };

  await fetchOnly(bind.params);
  await assert.rejects(
    fetchOnly({ owners: bind.params.reads.owners, by: "hour" }),
    (error) => {
      assert.deepEqual(describeFailure(error), {
        code: "TESTRIL_BINDING_REJECTED",
        details: {
          functionSlug: "erc20.token_balance",
          reason: "invalid_params",
        },
      });
      return true;
    },
  );
});
