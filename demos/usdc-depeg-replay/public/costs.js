export const asOf = "30 Dec 2026";

export const estimatedTestrilFees = "$0.0302 est.";

export const costs = [
  [
    "Testril",
    estimatedTestrilFees,
    "Minutes, three MCP queries",
    "No API key or subscription",
  ],
  [
    "Ormi Subgraphs",
    "$25/mo Gateway, $75/mo Production, per subgraph",
    "Custom subgraph + sync",
    "Needs feed and mint/burn indexing from Mar 2023",
  ],
  [
    "Dune",
    "$85/mo (Analyst), $75/mo billed annually",
    "Custom hourly SQL",
    "SQL over USDC and Chainlink data; credit use unknown",
  ],
  [
    "Archive RPC (Alchemy, QuickNode)",
    "Alchemy pay as you go, $0.50/1M CU; QuickNode $49/mo Build",
    "Hours + custom code",
    "Code for feed and logs; compute use unknown",
  ],
];

export const sources = [
  [
    "Testril quotes: supply 13881 + usdc-mints-burns 2438 + usdc-usd-feed 13881 = 30200 atoms = 0.0302 USDC",
    "https://api.testril.si/mcp",
  ],
  [
    "Ormi pricing: Gateway $25, Production $75 per subgraph/month",
    "https://ormilabs.com/pricing",
  ],
  ["Dune pricing", "https://dune.com/pricing"],
  [
    "How Dune credits work",
    "https://docs.dune.com/resources/credits-billing/how-credits-work",
  ],
  ["Alchemy pricing", "https://www.alchemy.com/pricing"],
  ["Alchemy log limits", "https://docs.alchemy.com/reference/eth-getlogs"],
  ["QuickNode pricing", "https://www.quicknode.com/pricing"],
  [
    "QuickNode log limits",
    "https://www.quicknode.com/docs/ethereum/eth_getLogs",
  ],
];
