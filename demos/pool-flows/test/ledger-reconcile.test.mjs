import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { reconcilePoolLedgers } from "../src/ledger-reconcile.mjs";

const day = JSON.parse(
  readFileSync(new URL("../recordings/day-2026-11-10.json", import.meta.url)),
);
const testril = day.providers.testril.rows;
const nansen = day.providers.nansen.rows;

test("the recorded ledgers agree on 7139 transfers", () => {
  const result = reconcilePoolLedgers({ testril, nansen });
  assert.equal(result.testrilCount, "7139");
  assert.equal(result.nansenCount, "7139");
  assert.equal(result.expectedCount, "7139");
  assert.equal(result.testrilNansenMatch, true);
  assert.equal(result.countsMatchExpected, true);
});

test("a count or identity mismatch is reported", () => {
  const short = reconcilePoolLedgers({
    testril,
    nansen: nansen.slice(0, -1),
  });
  assert.equal(short.testrilNansenMatch, false);
  assert.equal(short.countsMatchExpected, false);

  const otherToken = reconcilePoolLedgers({
    testril,
    nansen: nansen.map((row) => ({
      ...row,
      token: "0x0000000000000000000000000000000000000001",
    })),
  });
  assert.equal(otherToken.testrilNansenMatch, false);
  assert.equal(otherToken.countsMatchExpected, false);
});
