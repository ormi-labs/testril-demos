import { test } from "node:test";
import assert from "node:assert/strict";
import { failure } from "../src/errors.mjs";
import { binds, runPress } from "../src/press.mjs";
import { fakeTestril } from "./fake-testril.mjs";
import { fixtureRows, windows } from "./fixture.mjs";
import { connectVisitor, visitorWallet } from "./visitor.mjs";

async function peer(t, options) {
  const fake = fakeTestril({
    rows: fixtureRows,
    indexed: binds.map((b) => b.function_slug),
    ...options,
  });
  const url = await fake.listen();
  t.after(() => fake.close());
  return { fake, url };
}

test("the release flag stops a run before connecting", async () => {
  assert.equal((await runPress({ connect: assert.fail })).state, "disabled");
});

test("a wallet run reads unkeyed block pages and rederives the result", async (t) => {
  const { fake, url } = await peer(t, { maxReadBlocks: 80 });
  const run = await runPress({
    enabled: true,
    windows,
    connect: () => connectVisitor(url),
  });
  assert.equal(run.state, "done", run.error);
  assert.equal(run.matches, false);
  assert.equal(run.report.summary["L2-curator"].freezes, 1);
  assert.equal(run.report.summary["L2-curator"].followed, 1);
  assert.deepEqual(run.report.summary["L2-curator"].leads, [25]);
  assert.deepEqual(run.report.summary["naive-0.95"].leads, [10]);
  const reads = fake.calls.filter(({ tool, paid }) => tool === "read" && paid);
  assert.equal(reads.length, 4);
  assert.ok(reads.every(({ args }) => !("key" in args) && !("cursor" in args)));
  assert.deepEqual(
    fake.payments.map(({ type }) => type),
    ["deposit", "voucher", "voucher", "voucher"],
  );
});

test("a quote over the cap produces zero signatures and no settlement", async (t) => {
  const { fake, url } = await peer(t, { readAmount: 500001 });
  const wallet = visitorWallet();
  const signatures = [];
  const run = await runPress({
    enabled: true,
    windows,
    connect: () => connectVisitor(url, wallet, undefined, signatures),
  });
  assert.equal(run.failure.code, "LIMIT_EXCEEDED");
  assert.deepEqual(wallet.signed, []);
  assert.deepEqual(signatures, []);
  assert.deepEqual(fake.payments, []);
});

test("cancelling a wallet approval stops before submitting or journalling payment", async (t) => {
  const { fake, url } = await peer(t);
  const wallet = visitorWallet();
  let prompted = false;
  wallet.signTypedData = () => {
    prompted = true;
    throw failure("WALLET_CANCELLED");
  };
  const intents = [];
  const run = await runPress({
    enabled: true,
    windows,
    connect: () =>
      connectVisitor(url, wallet, undefined, [], (...args) =>
        intents.push(args),
      ),
  });
  assert.equal(run.failure.code, "WALLET_CANCELLED");
  assert.equal(prompted, true);
  assert.deepEqual(intents, []);
  assert.deepEqual(fake.payments, []);
});
