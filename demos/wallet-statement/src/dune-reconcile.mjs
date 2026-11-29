import { compare } from "../public/model.js";

export const expectedTransferCount = "7139";

export function reconcilePoolLedgers({ testril, nansen, dune } = {}) {
  if (!Array.isArray(testril) || !Array.isArray(nansen))
    throw new Error("Testril and Nansen ledgers are required.");
  const pair = compare(testril, nansen);
  const result = {
    expectedCount: expectedTransferCount,
    testrilCount: String(testril.length),
    nansenCount: String(nansen.length),
    testrilNansenMatch: pair.matches,
    countsMatchExpected:
      pair.matches &&
      String(testril.length) === expectedTransferCount &&
      String(nansen.length) === expectedTransferCount,
    dune: null,
  };
  if (dune === undefined || dune === null) return result;
  if (!Array.isArray(dune))
    throw new Error("Dune ledger must be a transfer list.");
  const against = compare(testril, dune);
  result.dune = {
    count: String(dune.length),
    matchesTestril: against.matches,
    matchesExpected:
      against.matches && String(dune.length) === expectedTransferCount,
  };
  return result;
}
