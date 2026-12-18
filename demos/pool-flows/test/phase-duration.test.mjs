import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { phaseDuration } from "../public/model.js";

const recording = (name) =>
  JSON.parse(
    readFileSync(new URL(`../recordings/${name}`, import.meta.url), "utf8"),
  );

test("recorded phase times include approve-and-sign waits from the same run", () => {
  for (const [file, expectedTimes] of [
    ["day", [8989, 6025, 1491, 276193]],
    ["totals", [7413, 4935, 2076, 5602]],
  ]) {
    const { testril, nansen } = recording(`${file}-2026-12-16.json`).providers;
    assert.deepEqual(
      [
        phaseDuration(testril, "preparation"),
        phaseDuration(testril, "query"),
        phaseDuration(testril, "provenance"),
        phaseDuration(nansen, "query"),
      ].map(Math.round),
      expectedTimes,
    );
  }
});

test("per-payment walletMs is used when every payment recorded it", () => {
  const provider = {
    timing: { query: 1000, preparation: 2000, wallet: 900 },
    payments: [
      { phase: "preparation", walletMs: 100 },
      { phase: "query", walletMs: 800 },
    ],
  };
  assert.equal(phaseDuration(provider, "preparation"), 2100);
  assert.equal(phaseDuration(provider, "query"), 1800);
});
