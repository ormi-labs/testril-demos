import { failure, describeFailure } from "./errors.mjs";

const validBlock = (n) => Number.isSafeInteger(n) && n >= 1;

// Find the Ethereum blocks bounding a UTC window through Testril, which resolves
// a time to the first block at or after it. This uses only free calls on the
// erc20.wallet_transfers binding: bind, then an unpaid provenance call over the
// same time window. Provenance names the window's own from_block/to_block,
// whether the range is materialized (outcome success) or not
// (range_unavailable). An unpaid read is not used for this: once the range is
// materialized, its payment quote's storage line covers only the blocks of the
// first page it would answer, which can end before the window does.
export async function resolveDay(report, testril) {
  try {
    const binding = await testril("bind", {
      chain_id: report.chain_id,
      function_slug: "erc20.wallet_transfers",
      params: { wallet: report.wallet, tokens: [report.token] },
    });
    const bound = binding?.value?.bound_function_id;
    if (
      binding?.value?.outcome !== "success" ||
      !/^sha256:[a-f0-9]{64}$/.test(bound ?? "")
    )
      throw new Error("Binding refused");
    const resolved = await testril("provenance", {
      bound_function_id: bound,
      from_time: report.from_time,
      to_time: report.to_time,
    });
    let range = null;
    const value = resolved?.value;
    if (!resolved?.challenge) {
      if (
        (value?.outcome === "success" ||
          (value?.outcome === "error" &&
            value.kind === "range_unavailable")) &&
        validBlock(value.from_block) &&
        validBlock(value.to_block)
      )
        range = [value.from_block, value.to_block];
    }
    if (!range) throw failure("SCOPE_UNAVAILABLE");
    const [from_block, to_block] = range;
    if (to_block <= from_block || to_block - from_block > 10000)
      throw failure("INVALID_REQUEST");
    return { ...report, from_block, to_block };
  } catch (error) {
    if (describeFailure(error)) throw error;
    throw failure("SCOPE_UNAVAILABLE");
  }
}
