// A recording is a fixture until a real run replaces it. A real run records
// what it paid; a fixture only carries the quoted total, which nothing paid.
// A run that read data an earlier run paid to index lists those payments as
// carriedPayments, so what it cost to produce is its own reads plus them.
const atomCount = (value) => typeof value === "string" && /^\d+$/.test(value);
const sum = (payments) =>
  payments.reduce((total, payment) => total + BigInt(payment.charge), 0n);

export function readRecording(recording) {
  const kind = recording?.metadata?.kind;
  const view = recording?.report?.view;
  if (
    typeof kind !== "string" ||
    !Array.isArray(view?.answer) ||
    !Array.isArray(view.wallets) ||
    !Array.isArray(view.heist?.series?.cold1) ||
    !Array.isArray(view.dispersal?.all49) ||
    typeof view.theft?.ETH !== "string" ||
    typeof recording.report.checks?.ok !== "boolean"
  )
    throw new Error("The recording does not match this demo.");
  const fixture = kind === "fixture";
  if (fixture !== (recording.spentAtoms === undefined))
    throw new Error("Only a recorded run reports what it paid.");
  if (!fixture && !atomCount(recording.spentAtoms))
    throw new Error("The recorded cost is not a count of USDC atoms.");
  if (fixture && !atomCount(recording.quotedAtoms))
    throw new Error("The quoted total is not a count of USDC atoms.");
  const carried = recording.carriedPayments ?? [];
  if (
    fixture
      ? carried.length || recording.carriedAtoms !== undefined
      : sum(carried).toString() !== (recording.carriedAtoms ?? "0")
  )
    throw new Error("The carried payments do not match the carried cost.");
  const earlier = recording.earlierPayments ?? [];
  if (carried.length || earlier.length) {
    const seen = new Set();
    for (const payment of [
      ...(recording.payments ?? []),
      ...carried,
      ...earlier,
    ]) {
      const key = JSON.stringify([
        payment.channelId,
        payment.operation,
        payment.submittedAt,
        payment.maximum,
      ]);
      if (seen.has(key))
        throw new Error("The recording lists a payment more than once.");
      seen.add(key);
    }
  }
  return {
    fixture,
    spentAtoms: recording.spentAtoms,
    quotedAtoms: fixture ? recording.quotedAtoms : undefined,
    carriedAtoms: fixture ? undefined : sum(carried).toString(),
    totalAtoms: fixture
      ? undefined
      : (BigInt(recording.spentAtoms) + sum(carried)).toString(),
  };
}
