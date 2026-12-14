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

for (const gap of ["missing", "expired"]) {
  test(`a ${gap} range in the last flow window refuses before any signature`, async (t) => {
    const later = {
      ...windows[0],
      id: "later",
      firstBlock: 300,
      lastBlock: 420,
    };
    const { fake, url } = await peer(t, {
      inventory: (bind) => [
        { from_block: 100, to_block: 220 },
        {
          from_block: 220,
          to_block:
            bind.function_slug.endsWith("vault_reallocations") &&
            gap === "missing"
              ? 420
              : 421,
          ...(bind.function_slug.endsWith("vault_reallocations") &&
            gap === "expired" && {
              cache_expiry_time: "2000-01-01T00:00:00Z",
            }),
        },
      ],
    });
    const wallet = visitorWallet();
    const signatures = [];
    const run = await runPress({
      enabled: true,
      windows: [...windows, later],
      connect: () => connectVisitor(url, wallet, undefined, signatures),
    });
    assert.equal(run.failure.code, "INDEX_LAPSED");
    assert.equal(
      run.error,
      "The index has lapsed; this run would need re-indexing.",
    );
    assert.deepEqual(
      fake.calls.map(({ tool }) => tool),
      ["bind", "inspect", "bind", "inspect"],
    );
    assert.deepEqual(wallet.signed, []);
    assert.deepEqual(signatures, []);
    assert.deepEqual(fake.payments, []);
  });
}

for (const expiryAfterQuote of [false, true]) {
  test(`mid-run expiry ${expiryAfterQuote ? "during submission" : "before the quote"} stops without buying coverage`, async (t) => {
    const { fake, url } = await peer(t, {
      readRefusal: (bind, _window, paid) =>
        bind.function_slug.endsWith("vault_reallocations") &&
        (!expiryAfterQuote || paid)
          ? { outcome: "error", kind: "range_unavailable" }
          : undefined,
    });
    const journal = [];
    const run = await runPress({
      enabled: true,
      windows,
      connect: () =>
        connectVisitor(url, undefined, undefined, [], (...entry) =>
          journal.push(entry),
        ),
    });
    assert.equal(run.failure.code, "INDEX_LAPSED");
    assert.deepEqual(
      fake.charges.map(({ tool }) => tool),
      ["read"],
    );
    assert.ok(fake.calls.every(({ tool }) => tool !== "materialize"));
    assert.equal(journal.at(-1)[0], null);
    assert.equal(
      journal.at(-1)[1].status,
      expiryAfterQuote ? "refused" : "confirmed",
    );
  });
}

test("a shortened page cannot count as a completed window", async (t) => {
  const { url } = await peer(t, {
    readBounds: ({ from_block, to_block }) => ({
      from_block,
      to_block: to_block - 1,
    }),
  });
  const run = await runPress({
    enabled: true,
    windows,
    connect: () => connectVisitor(url),
  });
  assert.equal(run.failure.code, "PROVIDER_INVALID_RESPONSE");
  assert.equal(run.report, undefined);
});

test("an empty but fully read flow window counts as covered", async (t) => {
  const { url } = await peer(t, {
    rows: (bind, range) =>
      bind.function_slug.endsWith("market_state")
        ? fixtureRows(bind, range)
        : [],
  });
  const run = await runPress({
    enabled: true,
    windows,
    connect: () => connectVisitor(url),
  });
  assert.equal(run.state, "done", run.error);
  assert.deepEqual(run.report.coverage, [{ state: 1, flow: 1 }]);
  assert.equal(run.report.summary["L2-curator"].episodes, 0);
});
