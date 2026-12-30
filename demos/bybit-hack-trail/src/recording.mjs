// A recording is a fixture until a real run replaces it. A real run records
// what it paid; a fixture only carries the quoted total, which nothing paid.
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
  if (!fixture && !/^\d+$/.test(recording.spentAtoms))
    throw new Error("The recorded cost is not a count of USDC atoms.");
  if (fixture && !/^\d+$/.test(recording.quotedAtoms))
    throw new Error("The quoted total is not a count of USDC atoms.");
  return {
    fixture,
    spentAtoms: recording.spentAtoms,
    quotedAtoms: fixture ? recording.quotedAtoms : undefined,
  };
}
