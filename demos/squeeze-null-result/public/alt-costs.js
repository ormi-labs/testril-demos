export const asOf = "14 Dec 2026";

export const alternatives = [
  [
    "Subgraph on The Graph",
    "≈$0 estimate (≈75 queries, 100,000/month free)",
    "Minutes",
    "Public Allocator only. Empty curator handlers.",
  ],
  [
    "Dune",
    "$75/month estimate (Analyst minimum)",
    "Hourly-state SQL",
    "Decoded Morpho/vault events. Query credits unpublished.",
  ],
  [
    "Archive RPC (Alchemy, QuickNode)",
    "Alchemy PAYG ≈$3 ($0.6–$6). QuickNode ≈5.7M credits (10M trial/$49 plan), estimate.",
    "Hours fetching + code",
    "Free-tier log limits.",
  ],
  [
    "DIY (free public RPCs)",
    "$0 estimate",
    "Two passes, ~3,900 Python lines, 1.3 GB cache",
    "Repeated 429s, five RPCs.",
  ],
];

export const workload =
  "Workload estimate: 74,525 market-hours at 3 calls each, ~872 log calls, ~59,520 block lookups and 7.12M compute units.";

export const sources = [
  [
    "The Graph pricing",
    "https://thegraph.com/pricing.md",
    "Updated 28 May 2026",
  ],
  ["The Graph billing", "https://thegraph.com/docs/en/billing/"],
  [
    "Morpho subgraph schema",
    "https://raw.githubusercontent.com/morpho-org/morpho-blue-subgraph/main/schema.graphql",
  ],
  [
    "Morpho subgraph handlers",
    "https://raw.githubusercontent.com/morpho-org/morpho-blue-subgraph/main/src/meta-morpho.ts",
    "Latest commit 11 Mar 2025",
  ],
  [
    "Morpho on The Graph Explorer",
    "https://thegraph.com/explorer/subgraphs/8Lz789DP5VKLXumTMTgygjU2xtuzx8AhbaacgN5PYCAs",
  ],
  [
    "How Dune credits work",
    "https://docs.dune.com/resources/credits-billing/how-credits-work",
  ],
  ["Dune pricing", "https://www.dune.com/pricing"],
  [
    "Dune vault reallocation data",
    "https://dune.com/data/metamorpho_vaults_multichain.metamorpho_evt_reallocatesupply",
  ],
  [
    "Dune Morpho market data",
    "https://dune.com/data/morpho_blue_ethereum.morphoblue_evt_accrueinterest",
  ],
  [
    "Alchemy method costs",
    "https://docs.alchemy.com/reference/compute-unit-costs",
  ],
  [
    "Alchemy compute units",
    "https://support.alchemy.com/articles/8414803342-what-are-compute-units-cus-and-throughput-compute-units-cups",
  ],
  ["Alchemy pricing", "https://www.alchemy.com/pricing"],
  ["Alchemy log limits", "https://docs.alchemy.com/reference/eth-getlogs"],
  ["QuickNode credits", "https://www.quicknode.com/api-credits"],
  ["QuickNode pricing", "https://www.quicknode.com/pricing"],
  [
    "Alchemy archive data",
    "https://www.alchemy.com/docs/what-is-archive-data-on-ethereum.md",
  ],
  [
    "Dwellir log cost comparison",
    "https://www.dwellir.com/blog/eth-getlogs-archive-cost-traps",
    "Sep 2026",
  ],
];
