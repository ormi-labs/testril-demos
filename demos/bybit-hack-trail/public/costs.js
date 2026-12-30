export const asOf = "30 Dec 2026";

// The Testril row is built from the recording; these are the alternatives.
export const alternatives = [
  [
    "Ormi Subgraphs",
    "$25-75/mo per subgraph",
    "Custom subgraph + sync",
    "Needs a subgraph that stores transfers and hourly balances, deployed and synced first",
  ],
  [
    "Dune",
    "$85/mo (Analyst)",
    "Custom SQL for transfers and hourly balances",
    "Decoded transfer tables; credit use unknown",
  ],
  [
    "Archive RPC (Alchemy, QuickNode)",
    "Alchemy $0.50 per 1M compute units; QuickNode $49/mo Build",
    "Hours + custom code",
    "Needs archive reads for past balances; compute use unknown",
  ],
];

export const sources = [
  ["Ormi pricing", "https://ormilabs.com/pricing"],
  ["Ormi Subgraphs overview", "https://docs.ormilabs.com/subgraphs/overview"],
  [
    "Ormi Subgraphs quickstart",
    "https://docs.ormilabs.com/subgraphs/quickstart",
  ],
  ["Dune pricing", "https://dune.com/pricing"],
  [
    "Dune plan data",
    "https://dune.com/public/graphql",
    "query PublicTeamServiceTiers",
  ],
  [
    "How Dune credits work",
    "https://docs.dune.com/resources/credits-billing/how-credits-work",
  ],
  ["Alchemy pricing", "https://www.alchemy.com/pricing"],
  ["QuickNode pricing", "https://www.quicknode.com/pricing"],
  [
    "CertiK Bybit incident analysis",
    "https://www.certik.com/skynet-report/bybit-incident-technical-analysis",
  ],
];
