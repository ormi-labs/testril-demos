import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { compareCounterparties, transferCount } from "../public/model.js";
import { reconcilePoolLedgers } from "../src/ledger-reconcile.mjs";

const day = JSON.parse(
  readFileSync(new URL("../recordings/day-2026-12-16.json", import.meta.url)),
);
const testril = day.providers.testril.rows;
const nansen = day.providers.nansen.rows;

test("the recorded ledgers agree on 7772 transfers", () => {
  const result = reconcilePoolLedgers({ testril, nansen, scope: day.scope });
  assert.equal(result.day, "2026-12-16");
  assert.equal(result.testrilCount, "7772");
  assert.equal(result.nansenCount, "7772");
  assert.equal(result.expectedCount, "7772");
  assert.equal(result.testrilNansenMatch, true);
  assert.equal(result.countsMatchExpected, true);
});

test("a count or identity mismatch is reported", () => {
  const short = reconcilePoolLedgers({
    testril,
    scope: day.scope,
    nansen: nansen.slice(0, -1),
  });
  assert.equal(short.testrilNansenMatch, false);
  assert.equal(short.countsMatchExpected, false);

  const otherToken = reconcilePoolLedgers({
    testril,
    scope: day.scope,
    nansen: nansen.map((row) => ({
      ...row,
      token: "0x0000000000000000000000000000000000000001",
    })),
  });
  assert.equal(otherToken.testrilNansenMatch, false);
  assert.equal(otherToken.countsMatchExpected, false);
});

test("all 976 recorded counterparties agree on counts and exact USDC amounts", () => {
  const totals = JSON.parse(
    readFileSync(
      new URL("../recordings/totals-2026-12-16.json", import.meta.url),
    ),
  );
  const { testril, nansen } = totals.providers;
  assert.equal(totals.scope.window, "2026-12-16");
  assert.equal(testril.rows.length, 976);
  assert.equal(transferCount(testril.rows, "totals"), "7772");
  assert.deepEqual(compareCounterparties(testril.rows, nansen.rows), {
    matches: true,
    countsMatch: true,
    amountsMatch: true,
  });
});
