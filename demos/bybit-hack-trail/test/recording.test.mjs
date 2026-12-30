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
const fixtureRecording = JSON.parse(
  await readFile(new URL("./fixture-recording.json", import.meta.url), "utf8"),
);

test("the shipped recording is the real recorded run and says what it paid", () => {
  assert.deepEqual(readRecording(recording), {
    fixture: false,
    spentAtoms: "343566",
    quotedAtoms: undefined,
  });
  assert.equal(recording.metadata.kind, "recorded");
  assert.equal(recording.report.checks.ok, true);
  assert.equal("quotedAtoms" in recording, false);
  assert.match(
    recording.report.view.answer[0],
    /90,375\.5479 stETH, 8,000 mETH and 15,000 cmETH/,
  );
  assert.deepEqual(recording.scope.map((bind) => bind.function_slug).sort(), [
    ...Array(6).fill("erc20.token_balance"),
    ...Array(6).fill("erc20.wallet_transfers"),
  ]);
});

test("a fixture carries its quoted total and no paid amount", () => {
  assert.deepEqual(readRecording(fixtureRecording), {
    fixture: true,
    spentAtoms: undefined,
    quotedAtoms: "330000",
  });
});

test("a real recorded run drops in with the amount it paid", () => {
  const real = {
    ...fixtureRecording,
    metadata: { kind: "recorded", label: "Recorded Testril run" },
    spentAtoms: "333000",
  };
  delete real.quotedAtoms;
  assert.deepEqual(readRecording(real), {
    fixture: false,
    spentAtoms: "333000",
    quotedAtoms: undefined,
  });
});

test("a recording that claims a cost as a fixture, or lacks one as a real run, is refused", () => {
  assert.throws(
    () => readRecording({ ...fixtureRecording, spentAtoms: "1" }),
    /Only a recorded run/,
  );
  const { spentAtoms: _paid, ...unpaid } = recording;
  assert.throws(() => readRecording(unpaid), /Only a recorded run/);
  assert.throws(
    () =>
      readRecording({
        ...recording,
        spentAtoms: "$0.33",
      }),
    /count of USDC atoms/,
  );
});

test("a fixture without a quoted total is refused", () => {
  const { quotedAtoms: _, ...unquoted } = fixtureRecording;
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
