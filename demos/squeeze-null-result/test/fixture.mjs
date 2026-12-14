import { usdc } from "../src/report.mjs";

const market = `0x${"34".repeat(32)}`;
const curator = `0x${"12".repeat(20)}`;
const vaults = [`0x${"ab".repeat(20)}`, `0x${"cd".repeat(20)}`];
export const windows = [
  {
    id: "mock",
    firstBlock: 100,
    lastBlock: 220,
    markets: [market],
    blocks: Array.from({ length: 121 }, (_, index) => 100 + index),
  },
];

const states = [
  { block: 99, utilization: "800000000000000000" },
  { block: 165, utilization: "960000000000000000" },
  { block: 175, utilization: "995000000000000000" },
  { block: 182, utilization: "700000000000000000" },
].map((state) => ({
  ...state,
  market_id: market,
  loan_token: usdc,
  total_supply_assets: "8000000000000",
}));
const flows = vaults.map((vault) => ({
  block: 150,
  market_id: market,
  vault,
  caller: curator,
  supplied_assets: "0",
  withdrawn_assets: "450000000000",
}));

export function fixtureRows({ function_slug }, { from_block, to_block }) {
  if (function_slug === "morpho_blue.vault_reallocations")
    return flows.filter(({ block }) => block >= from_block && block < to_block);
  const carried = states.findLast(({ block }) => block < from_block);
  return [
    ...(carried ? [carried] : []),
    ...states.filter(({ block }) => block >= from_block && block < to_block),
  ];
}
