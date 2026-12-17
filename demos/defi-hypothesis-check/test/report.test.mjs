import { test } from "node:test";
import assert from "node:assert/strict";
import { windows } from "./fixture.mjs";
import recording from "../recordings/historical-run.json" with { type: "json" };
import {
  conditions,
  metrics,
  recompute,
  signals,
  usdc,
} from "../src/report.mjs";

test("the committed counts reproduce the historical backtest's reported comparison", () => {
  // Published values from /workspace/squeeze-backtest/stage0b/REPORT.md,
  // Registered comparison and Coverage and target counts.
  const expected = [
    {
      episodes: 189,
      followed: 19,
      falseEpisodes: 157,
      unresolved: 13,
      precision: "10.1",
      recall: "20.0",
      base: "4.9",
      lift: "2.04",
      caught: 9,
      late: 6,
      alwaysOn: 0,
      median: 59,
      quietAlerts: 39,
      quietMarketHours: 20479,
      quietAlertsPerMarketMonth: "1.37",
    },
    {
      episodes: 187,
      followed: 48,
      falseEpisodes: 125,
      unresolved: 14,
      precision: "25.7",
      recall: "37.8",
      base: "4.9",
      lift: "5.22",
      caught: 17,
      late: 27,
      alwaysOn: 0,
      median: 18,
      quietAlerts: 33,
      quietMarketHours: 20479,
      quietAlertsPerMarketMonth: "1.16",
    },
  ];
  const { summary, windows } = recording;
  for (const [index, signal] of signals.entries()) {
    const raw = summary[signal];
    const m = metrics(raw);
    assert.deepEqual(m, recording.metrics[signal]);
    assert.equal(raw.freezes, 45);
    assert.deepEqual(
      {
        episodes: raw.episodes,
        followed: raw.followed,
        falseEpisodes: raw.episodes - raw.followed - raw.unresolved,
        unresolved: raw.unresolved,
        precision: (m.precision * 100).toFixed(1),
        recall: (m.recall * 100).toFixed(1),
        base: (m.baseRate * 100).toFixed(1),
        lift: m.lift.toFixed(2),
        caught: raw.leads.length,
        late: raw.late,
        alwaysOn: raw.alwaysOn,
        median: m.medianLead,
        quietAlerts: raw.controlEpisodes,
        quietMarketHours: raw.controlHours,
        quietAlertsPerMarketMonth: m.controlRate.toFixed(2),
      },
      expected[index],
    );
  }
  assert.deepEqual(
    conditions(
      ...signals.map((s) => summary[s]),
      windows.map((w) => w.coverage),
    ),
    recording.conditions,
  );
  assert.deepEqual(
    Object.keys(recording.conditions).filter(
      (key) => !recording.conditions[key],
    ),
    ["recall", "lift", "precision", "controlRate"],
  );
  assert.equal(
    (
      recording.metrics[signals[0]].lift / recording.metrics[signals[1]].lift
    ).toFixed(2),
    "0.39",
  );
  assert.deepEqual(
    windows.map((w) => w.freezes),
    [2, 20, 17, 2, 4],
  );
  assert.deepEqual(
    windows.map((w) => [w.blocks[0], w.blocks.at(-1), w.blockCount]),
    [
      [23257401, 23400558, 143157],
      [23622239, 23822302, 200063],
      [24609015, 24859941, 250926],
      [25634763, 25778250, 143487],
      [26452577, 26603249, 150672],
    ],
  );
  assert.equal(
    windows.reduce((sum, w) => sum + w.blockCount, 0),
    888305,
  );
  assert.equal(windows.at(-1).lastBlock - 18883124, 7720125);
});

test("late first state leaves eligible hours missing and cannot re-arm the naive alert", () => {
  const [window] = windows;
  const [market] = window.markets;
  const data = {
    [window.id]: {
      flowCovered: true,
      flows: [],
      state: [{ block: 145, utilization: "960000000000000000" }].map((row) => ({
        ...row,
        market_id: market,
        loan_token: usdc,
        total_supply_assets: "1000000",
      })),
    },
  };
  const missing = recompute(windows, data);
  assert.deepEqual(missing.coverage, [{ state: 75 / 120, flow: 1 }]);
  assert.equal(missing.conditions.coverage, false);
  assert.equal(missing.summary["naive-0.95"].episodes, 0);
  const preCreation = recompute(
    [{ ...window, firstEligibleHour: { [market]: 45 } }],
    data,
  );
  assert.deepEqual(preCreation.coverage, [{ state: 1, flow: 1 }]);
  assert.equal(preCreation.summary["naive-0.95"].episodes, 1);
});

test("per-window counts match the historical backtest and add up to the totals", () => {
  // Published values from stage0b/results/signal_metrics_by_window.csv (72 h).
  const expected = {
    C2: [2, 0, 0, 36, 0, 25, 2],
    W4: [20, 6, 11, 80, 13, 69, 22],
    W5: [17, 3, 3, 54, 6, 60, 18],
    C3: [2, 0, 0, 3, 0, 8, 2],
    W6: [4, 0, 3, 16, 0, 25, 4],
  };
  const { windows, summary } = recording;
  assert.deepEqual(
    windows.map((w) => w.id),
    Object.keys(expected),
  );
  for (const window of windows) {
    const [curator, naive] = signals.map((s) => window.signals[s]);
    assert.equal(curator.freezes, window.freezes);
    assert.equal(naive.freezes, window.freezes);
    assert.deepEqual(
      [
        window.freezes,
        curator.caught,
        naive.caught,
        curator.episodes,
        curator.followed,
        naive.episodes,
        naive.followed,
      ],
      expected[window.id],
    );
  }
  for (const signal of signals) {
    const sum = (field, list = windows) =>
      list.reduce((total, w) => total + w.signals[signal][field], 0);
    assert.equal(sum("freezes"), summary[signal].freezes);
    assert.equal(sum("caught"), summary[signal].leads.length);
    assert.equal(sum("caught"), summary[signal].stressCaught);
    assert.equal(sum("episodes"), summary[signal].episodes);
    assert.equal(sum("followed"), summary[signal].followed);
  }
  assert.deepEqual(
    signals.map(
      (s) =>
        windows.filter((w) => !w.control && w.signals[s].caught > 0).length,
    ),
    signals.map((s) => summary[s].stressWindows),
  );
});
