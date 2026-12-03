import { compare, scope } from "../public/model.js";

export const expectedTransferCount = "7139";
const report = scope("day");

function blockInDay(block) {
  return (
    Number.isSafeInteger(block) &&
    block >= report.from_block &&
    block < report.to_block
  );
}

function inScope(rows, block) {
  return rows.every((row) => {
    const token = row?.token?.toLowerCase();
    const from = row?.from?.toLowerCase();
    const to = row?.to?.toLowerCase();
    if (
      token !== report.token ||
      (from !== report.wallet && to !== report.wallet)
    )
      return false;
    if (row.block === undefined) return block !== "required";
    return blockInDay(row.block);
  });
}

export function reconcilePoolLedgers({ testril, nansen } = {}) {
  if (!Array.isArray(testril) || !Array.isArray(nansen))
    throw new Error("Testril and Nansen ledgers are required.");
  const pair = compare(testril, nansen);
  const baselinesAgree =
    pair.matches &&
    inScope(testril, "required") &&
    inScope(nansen, "if-present") &&
    String(testril.length) === expectedTransferCount &&
    String(nansen.length) === expectedTransferCount;
  return {
    expectedCount: expectedTransferCount,
    day: report.from_time.slice(0, 10),
    pool: report.wallet,
    token: report.token,
    testrilCount: String(testril.length),
    nansenCount: String(nansen.length),
    testrilNansenMatch:
      pair.matches &&
      inScope(testril, "required") &&
      inScope(nansen, "if-present"),
    countsMatchExpected: baselinesAgree,
  };
}
