import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import {
  conditions,
  matchesRecording,
  metrics,
  recompute,
  signals,
} from "../src/report.mjs";

const { verificationRows, ...recording } = JSON.parse(readFileSync(0, "utf8"));
const { summary, windows } = recording;
recording.metrics = Object.fromEntries(
  signals.map((signal) => [signal, metrics(summary[signal])]),
);
recording.conditions = conditions(
  summary[signals[0]],
  summary[signals[1]],
  windows.map((w) => w.coverage),
);
if (verificationRows) {
  const replay = recompute(windows, verificationRows);
  assert.ok(
    matchesRecording(replay, recording),
    JSON.stringify(replay.summary),
  );
  console.log(
    "Historical backtest sample and flow replay matches the recording.",
  );
}
writeFileSync(
  new URL("../recordings/historical-run.json", import.meta.url),
  JSON.stringify(recording) + "\n",
);
