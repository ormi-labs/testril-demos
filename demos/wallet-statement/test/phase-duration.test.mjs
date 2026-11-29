import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { phaseDuration } from "../public/model.js";

const recording = (name) =>
  JSON.parse(
    readFileSync(
      new URL(`../public/recordings/${name}`, import.meta.url),
      "utf8",
    ),
  );

test("recorded phase times include approve-and-sign waits from the same run", () => {
  const day = recording("day-2026-11-10.json");
  const t = day.providers.testril,
    n = day.providers.nansen;
  assert.equal(phaseDuration(t, "query"), t.timing.query + t.timing.wallet);
  assert.equal(phaseDuration(t, "preparation"), t.timing.preparation);
  assert.equal(phaseDuration(t, "provenance"), t.timing.provenance);
  assert.equal(phaseDuration(n, "query"), n.timing.query + n.timing.wallet);
  const totals = recording("totals-2026-11-10.json");
  const tt = totals.providers.testril,
    tn = totals.providers.nansen;
  assert.equal(
    phaseDuration(tt, "query"),
    tt.timing.query + tt.timing.wallet / 2,
  );
  assert.equal(
    phaseDuration(tt, "preparation"),
    tt.timing.preparation + tt.timing.wallet / 2,
  );
  assert.equal(phaseDuration(tt, "provenance"), tt.timing.provenance);
  assert.equal(phaseDuration(tn, "query"), tn.timing.query + tn.timing.wallet);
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
