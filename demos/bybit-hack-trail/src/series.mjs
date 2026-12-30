import { dispersalStepWei } from "./actors.mjs";

// Ether paid in gas stays well below this, so a 10,000 ETH transfer leaves
// its sender between 10,000 and 10,000.1 ETH lighter.
export const gasWei = 10n ** 17n;

// Balance rows to one array or map per owner. Gaps stay undefined: check.mjs
// reports them, and shape() fills them forward so a bad run still draws.
export function blockSeries(rows, read, owners) {
  const { from_block: fromBlock, to_block: toBlock } = read;
  const steps = toBlock - fromBlock;
  const balances = new Map(owners.map((owner) => [owner, new Array(steps)]));
  let strays = 0;
  let repeats = 0;
  for (const row of rows) {
    const column = balances.get(row.owner?.toLowerCase());
    const index = row.block - fromBlock;
    if (!column || !(index >= 0 && index < steps)) strays++;
    else if (column[index] !== undefined) repeats++;
    else column[index] = BigInt(row.balance);
  }
  return { fromBlock, toBlock, steps, balances, strays, repeats };
}

export function hourSeries(rows, hours, owners) {
  const balances = new Map(owners.map((owner) => [owner, new Map()]));
  let strays = 0;
  let repeats = 0;
  for (const row of rows) {
    const column = balances.get(row.owner?.toLowerCase());
    if (!column || !hours.includes(row.hour)) strays++;
    else if (column.has(row.hour)) repeats++;
    else column.set(row.hour, BigInt(row.balance));
  }
  return { balances, strays, repeats };
}

export function filled(values, first = 0n) {
  let last = first;
  return Array.from(values, (value) => (last = value ?? last));
}

// The step with the largest rise (sign 1) or fall (sign -1).
export function largestChange(values, sign) {
  let best = { index: null, amount: 0n };
  for (let index = 1; index < values.length; index++) {
    const amount = BigInt(sign) * (values[index] - values[index - 1]);
    if (amount > best.amount) best = { index, amount };
  }
  return best;
}

export function countStepDowns(values) {
  let count = 0;
  for (let index = 1; index < values.length; index++) {
    const fall = values[index - 1] - values[index];
    if (fall < dispersalStepWei - gasWei) continue;
    // Several 10,000 ETH sends can land in one block, so one drop can be a
    // multiple of 10,000 ETH. Count that multiple, allowing gas on each send.
    // A drop can also land a little under 10,000 ETH when the sender is paid
    // in the same block, so the lower bound allows that gas-sized shortfall.
    const steps = (fall + dispersalStepWei / 2n) / dispersalStepWei;
    if (steps < 1n) continue;
    const slack = steps * gasWei;
    const expected = steps * dispersalStepWei;
    if (fall >= expected - slack && fall <= expected + slack)
      count += Number(steps);
  }
  return count;
}
