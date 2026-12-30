// UTC times of the blocks in the 3-hour window (21 Feb 2025 14:00 to 17:00),
// read once from a public Ethereum RPC node (ethereum-rpc.publicnode.com).
// Blocks come every 12 seconds; the four missed slots are listed by the block
// that came 24 seconds after its predecessor. Replace this module's contents
// when the times come from native.wallet_transfers.
const firstBlock = 21895171;
const lastBlock = 21896067;
const firstSeconds = 1740146411;
const lateBlocks = [21895457, 21895470, 21895622, 21895891];

// "HH:MM" (UTC, truncated to the minute) of a block in the window; null for
// any other block.
export function blockTime(block) {
  if (block < firstBlock || block > lastBlock) return null;
  const late = lateBlocks.filter((late) => late <= block).length;
  const seconds = firstSeconds + 12 * (block - firstBlock + late);
  return new Date(seconds * 1000).toISOString().slice(11, 16);
}
