import { test } from "node:test";
import assert from "node:assert/strict";
import { createTransferProgress } from "../src/transfer-progress.mjs";
import { progressSteps, stepState } from "../public/progress-steps.js";

const states = (snapshot) =>
  Object.fromEntries(
    Object.entries(snapshot.steps).map(([key, step]) => [key, stepState(step)]),
  );

test("a Send resumed in a later invocation keeps its earlier RPC steps", async () => {
  // First invocation: sign and broadcast, then yield while the receipt is pending.
  const first = createTransferProgress(7);
  await first.track("RPC transaction preparation and signing", () => {});
  await first.track("RPC broadcast", () => {});
  const startedAt = Date.now() - 3000;

  // Second invocation: a fresh progress object rebuilt from the journal.
  const resumed = createTransferProgress(7);
  resumed.resume({ completed: ["prepare", "broadcast"], startedAt });
  let during;
  await resumed.track("RPC receipt wait and block verification", () => {
    during = resumed.snapshot();
  });
  assert.equal(during.steps.prepare.complete, true);
  assert.equal(during.steps.broadcast.complete, true);
  assert.equal(during.steps.confirm.active, 1);
  resumed.transferred();
  resumed.refreshing();
  resumed.finish("success");
  const finished = resumed.snapshot();
  assert.equal(finished.outcome, "success");
  assert.deepEqual(Object.values(states(finished)), [
    "Complete",
    "Complete",
    "Complete",
    "Not needed",
    "Not needed",
    "Not needed",
  ]);
  assert.ok(finished.phases.rpc.elapsedMs >= 3000);
});

test("a later step implies the earlier ones even without a journal hint", async () => {
  const resumed = createTransferProgress(1);
  let during;
  await resumed.track("RPC receipt wait and block verification", () => {
    during = resumed.snapshot();
  });
  assert.deepEqual(
    [during.steps.prepare, during.steps.broadcast].map(stepState),
    ["Complete", "Complete"],
  );
  assert.equal(stepState(during.steps.confirm), "In progress");
});

test("a failed Send does not report steps it never reached", async () => {
  const progress = createTransferProgress(1);
  await progress.track("RPC transaction preparation and signing", () => {});
  progress.finish("failed");
  assert.deepEqual(Object.values(states(progress.snapshot())).slice(0, 3), [
    "Complete",
    "Pending",
    "Pending",
  ]);
});

test("the shared model treats Testril activity and success as terminal for RPC", () => {
  const reading = progressSteps({ pay: { active: 1, started: true } });
  assert.deepEqual(
    ["prepare", "broadcast", "confirm"].map((key) => stepState(reading[key])),
    ["Complete", "Complete", "Complete"],
  );
  assert.equal(stepState(reading.pay), "In progress");
  const succeeded = progressSteps(
    { confirm: { active: 0, started: true, complete: true } },
    "success",
  );
  assert.ok(Object.values(succeeded).every((step) => step.complete));
  assert.deepEqual(progressSteps({}, "running").prepare, {
    active: 0,
    started: false,
    complete: false,
  });
});
