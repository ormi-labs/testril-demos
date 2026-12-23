import { compare } from "../public/model.js";

export const expectedTransferCount = "7772";

function inScope(rows, report, requireBlock) {
  return rows.every((row) => {
    const token = row?.token?.toLowerCase();
    const from = row?.from?.toLowerCase();
    const to = row?.to?.toLowerCase();
    if (
      token !== report.token ||
      (from !== report.wallet && to !== report.wallet)
    )
      return false;
    if (row.block === undefined) return !requireBlock;
    return (
      Number.isSafeInteger(row.block) &&
      row.block >= report.from_block &&
      row.block < report.to_block
    );
  });
}

export function reconcilePoolLedgers({ testril, nansen, scope } = {}) {
  if (!Array.isArray(testril) || !Array.isArray(nansen))
    throw new Error("Testril and Nansen ledgers are required.");
  const testrilNansenMatch =
    compare(testril, nansen).matches &&
    inScope(testril, scope, true) &&
    inScope(nansen, scope, false);
  return {
    expectedCount: expectedTransferCount,
    day: scope.from_time.slice(0, 10),
    pool: scope.wallet,
    token: scope.token,
    testrilCount: String(testril.length),
    nansenCount: String(nansen.length),
    testrilNansenMatch,
    countsMatchExpected:
      testrilNansenMatch && String(testril.length) === expectedTransferCount,
  };
}
