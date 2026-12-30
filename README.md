# Testril demos

Small, runnable demos showcasing [Testril](https://testril.ai).

MCP server: `https://dev.testril.ai/mcp`

## Demos

| Demo                                            | Run                                                 | Status                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ----------------------------------------------- | --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Move Money](demos/treasury-analysis/README.md) | `cd demos/treasury-analysis && npm ci && npm start` | Mock or live Base Sepolia: move USDC between three wallets using their full live balances, inspect balance and transfer evidence, track Testril costs, replay, reset, and download the source.                                                                                                                                                                                                                                                           |
| [Pool Volume](demos/pool-volume/README.md)      | `cd demos/pool-volume && npm ci && npm start`       | Initial local Testril/Allium comparison: exact hourly pool volumes, recording playback, and visitor-wallet payment flows. No measured recordings yet; paid vendor verification and prepared coverage are required before enabling fresh runs.                                                                                                                                                                                                            |
| [Pool Flows](demos/pool-flows/README.md)  | `cd demos/pool-flows && npm ci && npm start`  | Compare Testril and Nansen read cost and time for USDC pool flows. Dune (MPP) and Allium show N/A, with a single footnote below the comparison: Dune pay-per-call was removed from the Dune API in Dec 2026, and Allium's agent host was not reachable as of 2 Dec 2026. Compare complete ledgers or daily counterparty totals, with preparation/provenance charges separate; view a historical run or choose a UTC day and pay with a Base USDC wallet. |
| [DeFi Hypothesis Check](demos/defi-hypothesis-check/README.md) | `cd demos/defi-hypothesis-check && npm ci && npm start` | Compare curator withdrawals and utilization alerts in five Morpho Blue windows. Browse the public-RPC result and estimated Testril costs. |
| [Hack Investigation](demos/bybit-hack-trail/README.md) | `cd demos/bybit-hack-trail && npm ci && npm start` | The Bybit theft, Feb 2025: a flow diagram to scale and ETH balance charts across 54 wallets, 21 Feb – 4 Mar 2025 UTC. The recorded run is pending, so the page shows placeholder fixture data. |

Preview the Pool Volume layout example on [desktop](docs/screenshots/pool-volume-example-desktop.png) and [mobile](docs/screenshots/pool-volume-example-mobile.png). The example uses invented data and includes no benchmark timings or spending claims.

The interface follows Testril’s approved derivative style guide. It runs locally with Node.js 22.13+ on macOS or Linux. Preview the landing screen on [desktop](docs/screenshots/treasury-landing-desktop.png) and [mobile](docs/screenshots/treasury-landing-mobile.png), the [transfer replay](docs/screenshots/treasury-desktop.png), and the [provenance modal](docs/screenshots/treasury-provenance-desktop.png).

Mock mode simulates Arbitrum transactions, Testril reads, payment charges, and source evidence; it needs no credentials. Live mode uses Base Sepolia, local signing, real test USDC transfers, and paid MCP reads. It uses the full balances in the three demo wallets, shares one persistent session across tabs, and enforces separate charge and escrow caps. See the demo README for setup. `sub-cent-reads` and `paid-reader` remain planned independent downloads.

Preview Pool Flows on [desktop](docs/screenshots/pool-flows-desktop.png) and [mobile](docs/screenshots/pool-flows-mobile.png), including the wallet tab on [desktop](docs/screenshots/pool-flows-wallet-desktop.png) and [mobile](docs/screenshots/pool-flows-wallet-mobile.png).

## Plans

The [two-page brief](docs/demo-summary.pdf) ([Markdown](docs/demo-summary.md)) and [detailed plan](docs/demo-strategy.md) describe the broader demo series. [Download specifications](docs/demo-deliverables.md) describe proposed applications and exports; the [treasury sketch](docs/treasury-preview.svg) is an earlier design. [Function requirements](docs/function-briefs.md) and the [first-release build specification](docs/specs/first-release-data-functions.md) describe backend work for live integration.

The runnable demo’s README describes its current behavior; these planning documents cover future capabilities. To refresh the brief PDF, install `reportlab` and run `python docs/render_summary.py`.

Client setup, live recovery, and a code map are included in the
[treasury demo documentation](demos/treasury-analysis/README.md). Its folder is
self-contained and can be downloaded and run independently of these plans.

## Contributing

Read [AGENTS.md](AGENTS.md). Keep each demo self-contained, readable, and simple. Its README should explain what it shows, how to run it, and what to expect.

Hosted demos follow the [demo and harness failure contract](docs/specs/demo-harness-contract.md).
It defines ownership, structured failures, adapter validation, safe diagnostics,
and the integration checks required for each new demo. Each demo also documents
its supported failures within its own downloadable source.

## Production deployment

Production uses Cloudflare Workers Builds, connected to the private
`testril-demo-harness` repository. Harness pushes to `main` start its native
build. Public demo pushes call a Cloudflare Deploy Hook through the
[request workflow](https://github.com/ormi-labs/testril-demos/actions/workflows/deploy.yml).
That workflow reports whether the request succeeded; Cloudflare's build history
reports the checks and deployment result.

The native build selects the latest demo commit on `main`, tests both repositories,
deploys the Worker and assets, and verifies that production reports the tested
commit hashes at [the health endpoint](https://demos.testril.si/healthz).
Cloudflare manages deployment credentials. Repository administrators configure
only `CLOUDFLARE_DEPLOY_HOOK` here, containing the harness's `main` deploy-hook URL.
Downloaded demos need no deployment credentials.

## Status

This repository is public under the [MIT license](LICENSE). Move Money runs
locally and at [demos.testril.si/move-money](https://demos.testril.si/move-money).
