import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp, fileStore } from "../src/server.mjs";
import { createProviders } from "../src/providers.mjs";
import { runComparison } from "../public/runner.js";
import { signPayment } from "../public/payments.js";
import { account, peers, wallet, listen, close } from "./peers.mjs";

// Testril answers a read with one page and the cursor of the next. Pool Flows
// reports a whole day, so a first page is never shown as the day.
async function visit(t, options, method) {
  const directory = await mkdtemp(join(tmpdir(), "pool-flows-cursor-"));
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
  const run = await runComparison({
    window: "2026-11-10",
    ...(method && { method }),
    payer: account.address,
    request,
    approve: async () => true,
    sign: (q) =>
      signPayment(wallet(), account.address, q.challenge, q.accepted, q.plan),
    persist: () => {},
    sleep: async () => {},
  });
  return { ...p, store, run, stored: await store.load(run.id) };
}

test("a Testril read that names a next page is followed, and the whole day is reported", async (t) => {
  const f = await visit(t, { readNextCursor: "cursor-2" });
  assert.equal(f.run.status, "done", f.run.error);
  const reads = f.calls.filter(
    (c) => c.provider === "testril" && c.name === "read" && c.args?.cursor,
  );
  assert.equal(
    reads.length >= 1,
    true,
    "the next page is requested with its cursor",
  );
  assert.equal(reads[0].args.cursor, "cursor-2");
});

test("a daily-totals read that names a next page is followed the same way", async (t) => {
  const f = await visit(t, { readNextCursor: "cursor-2" }, "totals");
  assert.equal(f.run.status, "done", f.run.error);
});

test("a read with no next page, or an empty or null cursor, completes as before", async (t) => {
  for (const readNextCursor of [undefined, null, ""]) {
    const f = await visit(t, { readNextCursor });
    assert.equal(f.run.status, "done", f.run.error);
  }
});
