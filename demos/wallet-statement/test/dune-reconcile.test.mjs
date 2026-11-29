import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { reconcilePoolLedgers } from "../src/dune-reconcile.mjs";

const day = JSON.parse(
  readFileSync(new URL("../recordings/day-2026-11-10.json", import.meta.url)),
);
const testril = day.providers.testril.rows;
const nansen = day.providers.nansen.rows;

test("the recorded ledgers agree on 7139 transfers before a Dune trial exists", () => {
  const result = reconcilePoolLedgers({ testril, nansen });
  assert.equal(result.testrilCount, "7139");
  assert.equal(result.nansenCount, "7139");
  assert.equal(result.expectedCount, "7139");
  assert.equal(result.testrilNansenMatch, true);
  assert.equal(result.countsMatchExpected, true);
  assert.equal(result.dune, null);
});

test("a later Dune ledger is compared with the same transfer identity", () => {
  const matched = reconcilePoolLedgers({ testril, nansen, dune: testril });
  assert.equal(matched.dune.matchesTestril, true);
  assert.equal(matched.dune.matchesExpected, true);
  assert.equal(matched.dune.count, "7139");

  const short = reconcilePoolLedgers({
    testril,
    nansen,
    dune: testril.slice(0, 2),
  });
  assert.equal(short.countsMatchExpected, true);
  assert.equal(short.dune.matchesTestril, false);
  assert.equal(short.dune.count, "2");
  assert.equal(short.dune.matchesExpected, false);
});
