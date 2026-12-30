import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { readRecording } from "../src/recording.mjs";

const recording = JSON.parse(
  await readFile(
    new URL("../recordings/historical-run.json", import.meta.url),
    "utf8",
  ),
);

test("the shipped recording is a fixture with no cost until a real run drops in", () => {
  assert.deepEqual(readRecording(recording), {
    fixture: true,
    spentAtoms: undefined,
    quotedAtoms: "330000",
  });
  assert.equal(recording.report.checks.ok, true);
  assert.equal("spentAtoms" in recording, false);
  assert.deepEqual(recording.scope.map((bind) => bind.function_slug).sort(), [
    ...Array(6).fill("erc20.token_balance"),
    ...Array(6).fill("erc20.wallet_transfers"),
  ]);
});

test("a real recorded run drops in with the amount it paid", () => {
  const real = {
    ...recording,
    metadata: { kind: "recorded", label: "Recorded Testril run" },
    spentAtoms: "333000",
  };
  assert.deepEqual(readRecording(real), {
    fixture: false,
    spentAtoms: "333000",
    quotedAtoms: undefined,
  });
});

test("a recording that claims a cost as a fixture, or lacks one as a real run, is refused", () => {
  assert.throws(
    () => readRecording({ ...recording, spentAtoms: "1" }),
    /Only a recorded run/,
  );
  assert.throws(
    () => readRecording({ ...recording, metadata: { kind: "recorded" } }),
    /Only a recorded run/,
  );
  assert.throws(
    () =>
      readRecording({
        ...recording,
        metadata: { kind: "recorded" },
        spentAtoms: "$0.33",
      }),
    /count of USDC atoms/,
  );
});

test("a fixture without a quoted total is refused", () => {
  const { quotedAtoms: _, ...unquoted } = recording;
  assert.throws(() => readRecording(unquoted), /quoted total/);
});

test("a recording missing its answer, addresses, flows or cross-check is refused", () => {
  for (const field of ["answer", "wallets", "flows"]) {
    const { [field]: _, ...view } = recording.report.view;
    assert.throws(
      () =>
        readRecording({ ...recording, report: { ...recording.report, view } }),
      /does not match/,
      field,
    );
  }
  const { checks: _, ...report } = recording.report;
  assert.throws(
    () => readRecording({ ...recording, report }),
    /does not match/,
  );
});

test("a recording of another demo or window is refused", () => {
  assert.throws(() => readRecording({}), /does not match/);
  assert.throws(
    () =>
      readRecording({
        ...recording,
        report: { ...recording.report, view: { hours: [] } },
      }),
    /does not match/,
  );
});
