import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  comparisonCosts,
  formatMultiple,
  phaseDuration,
  vsTestrilCost,
  vsTestrilTime,
} from "../public/model.js";

const recording = (name) =>
  JSON.parse(
    readFileSync(new URL(`../recordings/${name}`, import.meta.url), "utf8"),
  );

test("formatMultiple uses integers from 10× and one decimal below", () => {
  assert.equal(formatMultiple(95.926), "96×");
  assert.equal(formatMultiple(7.0), "7×");
  assert.equal(formatMultiple(6.951), "7×");
  assert.equal(formatMultiple(3.24), "3.2×");
  assert.equal(formatMultiple(2.0), "2×");
  assert.equal(formatMultiple(-1), null);
});

test("vsTestril compares each vendor to Testril, or N/A", () => {
  assert.equal(vsTestrilCost(0.69, 0.007193), "96× Testril's cost");
  assert.equal(vsTestrilCost(0.05, 0.007193), "7× Testril's cost");
  assert.equal(vsTestrilCost(Number.NaN, 0.007193), "N/A");
  assert.equal(vsTestrilTime(160000, 4000), "40× slower");
  assert.equal(vsTestrilTime(4000, 8000), "2× faster");
  assert.equal(vsTestrilTime(Number.NaN, 4000), "N/A");
});

for (const [method, file, nansen, paidEarlier, readRatio, writeRatio, time] of [
  ["All transfers", "day", "690000", true, "96×", "0.8×", "41× slower"],
  ["Daily totals", "totals", "50000", false, "7×", "0.058×", "2× faster"],
]) {
  const load = () => recording(`${file}-2026-11-10.json`);
  test(`${method} compares read costs and includes preparation paid ${paidEarlier ? "earlier" : "in this run"}`, () => {
    const run = load();
    if (!paidEarlier) run.priorPreparation = { amount: "123" };
    const costs = comparisonCosts(run);
    assert.deepEqual(costs.readOnly, ["7193", nansen]);
    assert.deepEqual(costs.readWrite, ["867953", nansen]);
    assert.equal(costs.preparation.paidEarlier, paidEarlier);
    assert.equal(
      vsTestrilCost(Number(costs.readOnly[1]), Number(costs.readOnly[0])),
      `${readRatio} Testril's cost`,
    );
    assert.equal(
      vsTestrilCost(Number(costs.readWrite[1]), Number(costs.readWrite[0])),
      `${writeRatio} Testril's cost`,
    );
    assert.equal(
      vsTestrilTime(
        phaseDuration(run.providers.nansen, "query"),
        phaseDuration(run.providers.testril, "query"),
      ),
      time,
    );
  });

  test(`${method} leaves read-write unavailable when earlier preparation is unknown`, () => {
    const run = load();
    delete run.priorPreparation;
    run.providers.testril.payments = run.providers.testril.payments.filter(
      (payment) => payment.phase !== "preparation",
    );
    assert.deepEqual(comparisonCosts(run), {
      readOnly: ["7193", nansen],
      readWrite: null,
      preparation: null,
    });
  });
}

test("unconfirmed preparation, unconfirmed reads and unfinished providers suppress affected differentials", () => {
  const run = recording("totals-2026-11-10.json");
  run.priorPreparation = { amount: "860760" };
  run.providers.testril.payments.find(
    (payment) => payment.phase === "preparation",
  ).confirmed = false;
  assert.deepEqual(comparisonCosts(run).readOnly, ["7193", "50000"]);
  assert.equal(comparisonCosts(run).readWrite, null);
  run.providers.nansen.payments[0].confirmed = false;
  assert.equal(comparisonCosts(run).readOnly, null);
  assert.equal(comparisonCosts(run).readWrite, null);
  run.providers.nansen.payments[0].confirmed = true;
  run.providers.nansen.status = "running";
  assert.equal(comparisonCosts(run).readOnly, null);
  assert.equal(comparisonCosts(run).readWrite, null);
});
