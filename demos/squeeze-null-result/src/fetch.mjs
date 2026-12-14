import { failure } from "./errors.mjs";
import { succeeded } from "./testril.mjs";

// The MCP server drains its internal cursors and caps each reply at 8,000
// rows. Dense ranges can ask us to shorten to_block before offering a quote.
const pageBlocks = 14000;

function rangeOf(window, name) {
  const offset = name === "flows" ? 1 : 0;
  return {
    from_block: window.firstBlock + offset,
    to_block: window.lastBlock + offset,
  };
}

function covers(inventory, range, now) {
  let end = range.from_block;
  for (const piece of inventory) {
    if (piece.from_block > end) break;
    if (
      ![undefined, null].includes(piece.cache_expiry_time) &&
      !(Date.parse(piece.cache_expiry_time) > now)
    )
      continue;
    end = Math.max(end, piece.to_block);
    if (end >= range.to_block) return true;
  }
  return false;
}

async function readWindow(testril, id, range, onCharge) {
  const rows = [];
  for (let from = range.from_block; from < range.to_block;) {
    let to = Math.min(from + pageBlocks, range.to_block);
    for (;;) {
      const answer = await testril.call("read", {
        bound_function_id: id,
        from_block: from,
        to_block: to,
      });
      onCharge(answer);
      if (answer.kind === "range_unavailable") throw failure("INDEX_LAPSED");
      const end = Number(
        answer.message?.match(/end the window at `to_block` (\d+)/)?.[1],
      );
      if (answer.kind === "invalid_params" && end > from && end < to) {
        to = end;
        continue;
      }
      succeeded(answer, "read");
      if (
        answer.next_cursor ||
        !Array.isArray(answer.values) ||
        answer.from_block !== from ||
        answer.to_block !== to
      )
        throw failure("PROVIDER_INVALID_RESPONSE", {
          provider: "testril",
          operation: "read",
        });
      rows.push(...answer.values);
      from = to;
      break;
    }
  }
  return rows;
}

export async function fetchRows({ binds, windows, testril, run }) {
  const bound = [];
  for (const { name, function_slug, params } of binds) {
    const { bound_function_id: id } = succeeded(
      await testril.call("bind", { chain_id: 1, function_slug, params }),
      "bind",
      function_slug,
    );
    const inventory = await testril.call("inspect", {
      subject: "bound_function",
      bound_function_id: id,
    });
    if (inventory.outcome === "error") succeeded(inventory, "inspect");
    if (!Array.isArray(inventory.materialized))
      throw failure("PROVIDER_INVALID_RESPONSE", {
        provider: "testril",
        operation: "inspect",
      });
    const materialized = [...inventory.materialized].sort(
      (a, b) => a.from_block - b.from_block,
    );
    bound.push({ name, id, materialized });
  }

  const now = Date.now();
  for (const { name, materialized } of bound)
    for (const window of windows)
      if (!covers(materialized, rangeOf(window, name), now))
        throw failure("INDEX_LAPSED");

  const result = Object.fromEntries(windows.map(({ id }) => [id, {}]));
  const pay = (answer) => {
    if (answer.receipt?.state === "paid")
      run.spentAtoms = (
        BigInt(run.spentAtoms) + BigInt(answer.receipt.amount.atoms)
      ).toString();
  };
  for (const { name, id } of bound) {
    for (const window of windows) {
      const data = result[window.id];
      data[name] = await readWindow(testril, id, rangeOf(window, name), pay);
      if (name === "flows") data.flowCovered = true;
    }
  }
  return result;
}
