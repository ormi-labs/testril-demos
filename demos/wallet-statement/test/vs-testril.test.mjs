import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  evidenceCosts,
  formatMultiple,
  phaseDuration,
  vsTestrilCost,
  vsTestrilTime,
} from "../public/model.js";

const recording = (name) =>
  JSON.parse(
    readFileSync(
      new URL(`../public/recordings/${name}`, import.meta.url),
      "utf8",
    ),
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

test("recorded query figures report Nansen relative to Testril", () => {
  const day = recording("day-2026-11-10.json");
  const totals = recording("totals-2026-11-10.json");
  const dayTestril = Number(
    evidenceCosts(day.providers.testril.payments, "query").amount,
  );
  const dayNansen = Number(
    evidenceCosts(day.providers.nansen.payments, "query").amount,
  );
  const totalsTestril = Number(
    evidenceCosts(totals.providers.testril.payments, "query").amount,
  );
  const totalsNansen = Number(
    evidenceCosts(totals.providers.nansen.payments, "query").amount,
  );
  assert.equal(vsTestrilCost(dayNansen, dayTestril), "96× Testril's cost");
  assert.equal(vsTestrilCost(totalsNansen, totalsTestril), "7× Testril's cost");
  assert.equal(
    vsTestrilTime(
      phaseDuration(day.providers.nansen, "query"),
      phaseDuration(day.providers.testril, "query"),
    ),
    "41× slower",
  );
  assert.equal(
    vsTestrilTime(
      phaseDuration(totals.providers.nansen, "query"),
      phaseDuration(totals.providers.testril, "query"),
    ),
    "2× faster",
  );
});
