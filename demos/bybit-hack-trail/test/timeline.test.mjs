import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dispersal } from "../src/dispersal.mjs";
import { blockTime } from "../public/block-times.js";
import { timelineModel } from "../public/timeline-model.js";

import { transferMoves } from "../src/report.mjs";

const load = async (path) =>
  JSON.parse(await readFile(new URL(path, import.meta.url), "utf8"));
const recording = await load("../recordings/historical-run.json");
const { view } = recording.report;
const moves = transferMoves(recording.data);
const model = timelineModel(view, moves);
const { stops, events } = model;
const event = (id) => events.find((entry) => entry.id === id);
const stopAt = (block) => stops.find((stop) => stop.block === block);

test("the timeline starts before the theft and ends with everything moved", () => {
  assert.equal(stops[0].label, "21 Feb, 14:00 UTC");
  assert.ok(Object.values(stops[0].progress).every((value) => value === 0));
  assert.ok(Object.values(stops.at(-1).progress).every((value) => value === 1));
});

test("every key event is listed in order, by block or recorded hour", () => {
  assert.deepEqual(
    events.map(({ name, day, when }) => [name, day, when]),
    [
      ["Theft", "21 Feb", "14:16"],
      ["Swaps", "21 Feb", "14:41–15:32"],
      ["Dispersal", "21 Feb", "14:56–16:05"],
      ["cmETH recovered", "22 Feb", "09:00 hour"],
      ["Swap Consolidator empties", "3 Mar", "18:00 hour"],
      ["CEO report", "4 Mar", ""],
    ],
  );
  assert.deepEqual(
    events.map((entry) => entry.stop),
    events.map((entry) => entry.stop).toSorted((a, b) => a - b),
  );
});

test("block stops show the block's own UTC time, never a block number", () => {
  const stopOf = (id) => stops[event(id).stop];
  assert.equal(stopOf("theft").block, 21895251);
  assert.equal(stopOf("theft").label, "21 Feb, 14:16 UTC");
  assert.equal(stopOf("swaps").label, "21 Feb, 15:32 UTC");
  assert.equal(stopOf("dispersal").label, "21 Feb, 16:05 UTC");
  for (const stop of stops.filter((entry) => entry.block))
    assert.match(stop.label, /^21 Feb, \d\d:\d\d UTC$/);
  assert.equal(stopOf("cmeth").label, "22 Feb, 09:00 UTC hour");
  // The consolidator is empty at 18:00, not when the drain starts at 15:00.
  assert.equal(stopOf("later").label, "3 Mar, 18:00 UTC hour");
  assert.equal(stopOf("later").progress.later, 1);
  // The report names a day, so no hour is shown.
  assert.equal(stopOf("report").label, "4 Mar");
  assert.equal(stopOf("report").block, null);
});

test("stored block times are the blocks' real times, truncated to the minute", () => {
  // Fetched from a public Ethereum RPC node: timestamps in UTC.
  assert.equal(blockTime(21895171), "14:00"); // 14:00:11
  assert.equal(blockTime(21895251), "14:16"); // 14:16:11, the cited theft time
  assert.equal(blockTime(21895456), "14:57"); // 14:56:59, before a missed slot
  assert.equal(blockTime(21895457), "14:57"); // 14:57:11, 24 s after it
  assert.equal(blockTime(21896067), "17:00"); // 17:00:11
  assert.equal(blockTime(21896068), null);
});

test("the scale steps through the first hours, not through uniform hours", () => {
  const inWindow = stops.filter((stop) => stop.block !== null);
  assert.ok(inWindow.length > 30);
  assert.ok(stops.length - inWindow.length <= 10);
  for (const [from, to] of stops.slice(1).map((stop, i) => [stops[i], stop]))
    for (const key of Object.keys(to.progress))
      assert.ok(to.progress[key] >= from.progress[key], `${key} goes back`);
});

test("each element fills from its own recorded receipt, never before", () => {
  const first = (key) => stops.find((stop) => stop.progress[key] > 0).block;
  const full = (key) => stops.find((stop) => stop.progress[key] >= 1).block;
  assert.equal(first("swapper"), 21895377);
  assert.equal(first("venue-paraswap"), 21895387);
  assert.equal(first("venue-uniswap"), 21895538);
  assert.equal(first("venue-dodo"), 21895553);
  assert.equal(first("holder"), 21895586);
  assert.equal(first("funded"), 21895396);
  assert.equal(full("funded"), 21895630);
  const swapped = stopAt(21895387).progress;
  assert.equal(swapped.funded, 0);
  assert.equal(swapped["venue-dodo"], 0);
  assert.equal(swapped["venue-uniswap"], 0);
  assert.equal(swapped.holder, 0);
  // The consolidator is not yet fully funded when the swaps' last venue sends.
  assert.ok(stopAt(21895607).progress.funded < 1);
  assert.ok(stopAt(21895586).progress.funded > 0.5);
});

test("each dispersal send adds its share, from the balances", () => {
  const sends = stops
    .map((stop) => stop.progress.primary)
    .filter((value, i, all) => value !== all[i - 1] && value > 0);
  assert.equal(sends[0], 1 / view.dispersalSummary.fromPrimaryReceiver);
  assert.equal(sends.at(-1), 1);
  assert.equal(stops.find((stop) => stop.progress.primary > 0).block, 21895451);
  const swept = stops.find((stop) => stop.progress.consolidator > 0);
  assert.equal(swept.block, 21895789);
  assert.equal(swept.progress.primary, 1);
  assert.equal(swept.progress.consolidator, 1 / 9);
  const half = stops.find((stop) => stop.progress.later > 0);
  assert.ok(half.progress.later > 0.4 && half.progress.later < 0.5);
});

test("the chart marker position agrees with the end-of-hour samples", () => {
  // Hourly samples are balances at the end of their hour: before the theft
  // the marker is at the 14:00 time, one sample before the "14" sample.
  const { hours } = view.dispersal;
  assert.equal(stops[0].hourIndex, hours.indexOf("2025-02-21T13"));
  const theft = stops[event("theft").stop];
  assert.equal(theft.blockStep, 80);
  assert.ok(theft.hourIndex > stops[0].hourIndex);
  assert.ok(theft.hourIndex < hours.indexOf("2025-02-21T14"));
  assert.equal(
    stops[event("cmeth").stop].hourIndex,
    hours.indexOf("2025-02-22T09"),
  );
  assert.equal(stops.at(-1).hourIndex, hours.indexOf("2025-03-04T00"));
});

test("a recording without the later hours still gets a timeline", () => {
  const trimmed = {
    ...view,
    dispersal: { ...view.dispersal, consolidatorDrainHour: null },
    outside: { ...view.outside, cmethRecoveredAt: "none" },
  };
  const { events: kept } = timelineModel(trimmed, moves);
  assert.deepEqual(
    kept.map((entry) => entry.id),
    ["theft", "swaps", "dispersal", "report"],
  );
});

test("the placeholder fixture also builds a timeline", async () => {
  const fixture = await load("./fixture-recording.json");
  const built = timelineModel(fixture.report.view, transferMoves(fixture.data));
  assert.deepEqual(
    built.events.map((entry) => entry.id),
    ["theft", "swaps", "dispersal", "cmeth", "later", "report"],
  );
  // Its blocks are outside the stored window, so only the date is shown.
  assert.equal(built.stops[0].label, "21 Feb");
  assert.equal(built.events[0].when, "");
});

test("the dispersal wallets are 49 distinct, full addresses in two groups", () => {
  const all = [
    ...dispersal.fromPrimaryReceiver,
    ...dispersal.fromSwapConsolidator,
  ];
  assert.equal(dispersal.fromPrimaryReceiver.length, 40);
  assert.equal(dispersal.fromSwapConsolidator.length, 9);
  assert.equal(new Set(all).size, 49);
  for (const address of all) assert.match(address, /^0x[0-9a-f]{40}$/);
});
