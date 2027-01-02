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
  console.log("Recorded sample and flow replay matches the recording.");
}
const target = new URL("../recordings/historical-run.json", import.meta.url);
try {
  const existing = JSON.parse(readFileSync(target, "utf8"));
  if (
    existing.metadata?.kind === "testril" &&
    recording.metadata?.kind !== "testril"
  ) {
    throw new Error(
      "Refusing to overwrite the Testril recording with an earlier recording.",
    );
  }
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
writeFileSync(target, JSON.stringify(recording) + "\n");
