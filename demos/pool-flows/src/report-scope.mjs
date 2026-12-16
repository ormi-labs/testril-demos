import { failure, describeFailure } from "./errors.mjs";

const validBlock = (n) => Number.isSafeInteger(n) && n >= 1;

function quotedRange(challenge) {
  const lines = Array.isArray(challenge?.lines) ? challenge.lines : [];
  const ranges = lines
    .filter(
      (line) =>
        line?.label === "storage" &&
        validBlock(line.from_block) &&
        validBlock(line.to_block),
    )
    .map((line) => [line.from_block, line.to_block]);
  if (
    !ranges.length ||
    ranges.some(([from, to]) => from !== ranges[0][0] || to !== ranges[0][1])
  )
    return null;
  return ranges[0];
}

// Find the Ethereum blocks bounding a UTC window through Testril, which resolves
// a time to the first block at or after it. This uses only free calls on the
// erc20.wallet_transfers binding: bind, then an unpaid read over the same time
// window. When the range is not materialized, the read answers range_unavailable
// with the resolved from_block/to_block. When it is materialized, the read
// answers with a payment quote whose storage line names the same blocks. The
// quote is never paid here.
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
    const read = await testril("read", {
      bound_function_id: bound,
      from_time: report.from_time,
      to_time: report.to_time,
    });
    let range = null;
    if (read?.challenge) {
      if (read.challenge.error !== "payment_required")
        throw new Error("Unexpected quote");
      range = quotedRange(read.challenge);
    } else {
      const value = read?.value;
      if (
        value?.outcome === "error" &&
        value.kind === "range_unavailable" &&
        validBlock(value.from_block) &&
        validBlock(value.to_block)
      )
        range = [value.from_block, value.to_block];
      else if (value?.outcome === "success")
        throw new Error("Unexpected unpaid data");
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
