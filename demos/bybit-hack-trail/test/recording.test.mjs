import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { readRecording } from "../src/recording.mjs";
import { chargeCap, depositAtoms } from "../src/payments.mjs";

const recording = JSON.parse(
  await readFile(
    new URL("../recordings/historical-run.json", import.meta.url),
    "utf8",
  ),
);
const fixtureRecording = JSON.parse(
  await readFile(new URL("./fixture-recording.json", import.meta.url), "utf8"),
);

test("the shipped recording is the paid run", () => {
  assert.deepEqual(readRecording(recording), {
    fixture: false,
    spentAtoms: "2400",
    quotedAtoms: undefined,
    carriedAtoms: "643067",
    totalAtoms: "645467",
  });
  assert.equal(recording.metadata.kind, "recorded");
  assert.equal(recording.report.checks.ok, true);
  assert.deepEqual(
    recording.scope.map((bind) => bind.function_slug).sort(),
    [
      ...Array(4).fill("erc20.token_balance"),
      ...Array(4).fill("erc20.wallet_transfers"),
      ...Array(2).fill("native.balance"),
    ].sort(),
  );
});

test("a fixture carries its quoted total and no paid amount", () => {
  assert.deepEqual(readRecording(fixtureRecording), {
    fixture: true,
    spentAtoms: undefined,
    quotedAtoms: "220000",
    carriedAtoms: undefined,
    totalAtoms: undefined,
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
    carriedAtoms: "0",
    totalAtoms: "333000",
  });
});

test("the cost shown is all earlier materializations this run reads plus this run's reads", () => {
  const { carriedPayments, payments } = recording;
  assert.equal("earlierPayments" in recording, false);
  const key = ({ channelId, submittedAt }) => channelId + submittedAt;
  const all = [...carriedPayments, ...payments];
  assert.equal(new Set(all.map(key)).size, all.length, "no payment twice");
  assert.deepEqual(
    carriedPayments
      .filter(({ bind }) => bind.startsWith("native-"))
      .map(({ bind, jobId, charge, operation }) => [
        bind,
        jobId,
        charge,
        operation,
      ]),
    [
      ["native-core-3h", "job:1698", "41228", "materialize"],
      ["native-all-12d", "job:1699", "374455", "materialize"],
    ],
  );
  assert.deepEqual(
    carriedPayments
      .filter(({ bind }) => !bind.startsWith("native-"))
      .map(({ bind, jobId, charge }) => [bind, jobId, charge]),
    [
      ["token-balance-cold-wallet-1", "job:1658", "54251"],
      ["token-balance-exploiter-1", "job:1659", "52764"],
      ["token-balance-exploiter-2", "job:1660", "64694"],
      ["token-balance-exploiter-4", "job:1661", "52815"],
      ["transfers-cold-wallet-1", null, "756"],
      ["transfers-exploiter-1", null, "725"],
      ["transfers-exploiter-2", null, "698"],
      ["transfers-exploiter-4", null, "681"],
    ],
  );
  assert.ok(payments.every(({ operation }) => operation === "read"));
  assert.equal(
    payments.reduce((sum, { charge }) => sum + BigInt(charge), 0n),
    BigInt(recording.spentAtoms),
  );
  assert.throws(
    () => readRecording({ ...recording, carriedAtoms: "1" }),
    /carried payments/,
  );
  assert.throws(
    () =>
      readRecording({
        ...fixtureRecording,
        carriedPayments,
        carriedAtoms: "415683",
      }),
    /carried payments/,
  );
});

test("a recording that claims a cost as a fixture, or lacks one as a real run, is refused", () => {
  assert.throws(
    () => readRecording({ ...fixtureRecording, spentAtoms: "1" }),
    /Only a recorded run/,
  );
  const real = { ...fixtureRecording, metadata: { kind: "recorded" } };
  delete real.quotedAtoms;
  assert.throws(() => readRecording(real), /Only a recorded run/);
  assert.throws(
    () => readRecording({ ...real, spentAtoms: "$0.33" }),
    /count of USDC atoms/,
  );
});

test("a fixture without a quoted total is refused", () => {
  const { quotedAtoms: _, ...unquoted } = fixtureRecording;
  assert.throws(() => readRecording(unquoted), /quoted total/);
});

test("a recording missing its answer, addresses, series, theft or cross-check is refused", () => {
  for (const field of ["answer", "wallets", "heist", "dispersal", "theft"]) {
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
        report: { ...recording.report, view: { answer: [] } },
      }),
    /does not match/,
  );
});

test("a fully cold wallet run fits the payment limit and the deposit", () => {
  // Native balances as run 1 paid; transfers as paid for 8 days; reads as this
  // run paid. Token balances either scaled from the 8-day charges to the 2 days
  // read (linear, unverified) or, conservatively, as paid.
  const paid = (prefix, payments) =>
    payments
      .filter(({ bind }) => bind.startsWith(prefix))
      .map(({ charge }) => BigInt(charge));
  const sum = (list) => list.reduce((a, b) => a + b, 0n);
  const tokens = paid("token-balance-", recording.carriedPayments);
  const dearest = tokens.reduce((a, b) => (a > b ? a : b));
  const rest =
    sum(paid("native-", recording.carriedPayments)) +
    sum(paid("transfers-", recording.carriedPayments)) +
    BigInt(recording.spentAtoms);
  const scaledLikely = rest + sum(tokens) / 4n;
  const scaledDearest = rest + (dearest * 4n * 2n) / 8n;
  const unscaled = rest + sum(tokens);
  assert.equal(scaledLikely, 477074n);
  assert.equal(scaledDearest, 485637n);
  assert.equal(unscaled, 645467n);
  assert.equal(chargeCap, 650000n);
  assert.equal(depositAtoms, 650000n);
  assert.ok(unscaled <= chargeCap);
  assert.ok(unscaled <= depositAtoms);
});

test("a carried payment listed twice is refused", () => {
  const duplicate = recording.carriedPayments[0];
  assert.throws(
    () =>
      readRecording({
        ...recording,
        carriedPayments: [...recording.carriedPayments, duplicate],
        carriedAtoms: String(
          BigInt(recording.carriedAtoms) + BigInt(duplicate.charge),
        ),
      }),
    /more than once/,
  );
});
