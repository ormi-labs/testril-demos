# Market Event Replay

The USDC depeg, March 2023.

Replay the Chainlink USDC/USD price beside hourly USDC burns and mints on
Ethereum from 10–14 March 2023 UTC. The report shows the lowest price, peak net
burn, and total burned and minted. It checks the hourly supply change against
zero-address transfers wherever a previous supply snapshot exists.

An agent did this with Testril in three queries for $0.013, with no API key,
account, subscription or custom indexer. Historical Run opens by default and shows a
recorded run. Select **Run with your Wallet** to produce a live result in the
same layout. **Download this run** exports the displayed data, scope, report
and checks, with payment evidence for live runs. The source ZIP contains the
standalone project.

## Run

Use Node.js 22.13 or later. From this directory:

```sh
npm ci
npm run build
node src/server.mjs
```

Open http://127.0.0.1:4180. The recorded result requires no wallet. The run
button uses a browser wallet already on Base mainnet, holding Base USDC. The
local server uses `PORT` (default `4180`) and `TESTRIL_MCP_URL` (default
`https://api.testril.si/mcp`). The browser sends MCP requests to its own
origin. Hosts can mount `createApi` from `src/api.mjs` with their own asset
loader, admission control and failure handler.

## Static page

`npm run build` writes the recorded run's headline numbers, cross-check, burner
table, Costs table and sources into `public/index.html` between
`<!--static:…-->` markers, so the raw HTML carries the answer without
JavaScript. `app.js` re-renders the headline numbers, cross-check and burner
table with identical content (a browser test compares them). The Costs rows
and source links are static only. The build fails if the recording has no valid
`spentAtoms`; commit the regenerated file after changing the recording or
`public/costs.js`.

## Costs

The Costs table compares Testril with Ormi Subgraphs, Dune and an archive RPC
provider on fees, effort and catch. Pricing sources are
under **Sources & Assumptions**; edit them in `public/costs.js`.

The recorded run was made on Testril 0.20.2 and paid $0.012868 in total: 12799
atoms for the three materialize calls and 69 atoms for the three reads. The page
reads that amount from the recording's top-level `spentAtoms` field and shows it
rounded to three decimals ($0.013) in the intro and the Testril fees cell.
Amounts under $0.001 keep their digits, so a cheap run never shows $0.000. The
exact atoms stay in Sources & Assumptions and the payment details. Without a valid `spentAtoms`, the
intro cost sentence is hidden once the page loads. On **Run with your Wallet** the Costs
section stays hidden until the run finishes, then shows the amount that run
paid; the recorded run's breakdown appears only on **Historical Run**.

Before paying Testril, the agent gets an itemized quote with the exact USDC amount, and
it pays only that.

## Limits and recovery

Each run deposits funds into an escrow channel to pay the service charges.
Unspent funds stay in that run's escrow channel. There is no withdrawal
control in the demo.
Each attempt uses a fresh channel and a temporary voucher signer in memory.
The relay checks payment terms independently: the signed voucher is cumulative
from zero and the fixed deposit uses a single ERC-3009 nonce per channel.

Offers must be for Base USDC, payable to Testril's Safe, with the supported
batch-settlement terms. The wallet stays on its current chain and must already be
on Base to sign. The browser serializes attempts across tabs and saves intent
before forwarding a signed payment. On reload it checks that journal without
making a payment. A missing or conflicting settlement response leaves the
attempt blocked. Use **Run details** to see the saved evidence. After checking
your wallet and settlement independently, use **Discard this attempt** to
archive the unresolved intent and enable a fresh run. There is no automatic
retry of an uncertain payment. Retain the site's browser storage while an
attempt is unresolved.

## Replace the recording

Configure the authorized payer and endpoint in the process environment and use
the smoke command below. It writes `live-smoke-run.json` only for a run
with passing cross-checks. Review that export, then copy it over the recording
and regenerate the bundle and ZIP. Move `live-smoke-payments.jsonl` outside the
project directory before another smoke attempt, so an archived journal cannot
be bundled into `public/source.zip`.

```sh
ALLOW_PAID_SMOKE=1 node test/live-smoke.mjs
cp live-smoke-run.json recordings/historical-run.json
npm run build
```

The recording keeps the same schema, so the page needs no other change, but
the page copy, `public/costs.js` and the tests name the recorded numbers (cost,
lowest price, totals); update them to match. Its `spentAtoms` and
`metadata.kind` fields tell the page and tests whether a run is recorded. The smoke script refuses to start without the opt-in flag,
`TESTRIL_PAYER_KEY` and `TESTRIL_MCP_URL`. It uses the same client and
retains unsigned payment intent in a separate local journal. `node test/record-fixture.mjs`
regenerates the synthetic fixture recording, and refuses to overwrite a real
one.

## Failures

`describeFailure(error)` in `src/errors.mjs` returns a branded
`{ code, details }` descriptor for demo failures. Other errors have no
descriptor.

| Code                        | Meaning                                                   | Detail fields               |
| --------------------------- | --------------------------------------------------------- | --------------------------- |
| `LIMIT_EXCEEDED`            | Quote or authorization outside the accepted payment terms | None                        |
| `INVALID_PAYMENT_TERMS`     | Unsupported quote, wallet chain, or authorization         | `field`                     |
| `PAYMENT_UNCERTAIN`         | Settlement of a forwarded authorization is unverified     | `provider, operation`       |
| `STATE_UNAVAILABLE`         | Browser payment journal could not be read or written      | None                        |
| `WALLET_CANCELLED`          | Visitor declined the wallet request                       | None                        |
| `WALLET_UNAVAILABLE`        | Wallet or account is unavailable                          | None                        |
| `INVALID_REQUEST`           | Relay request has an unsupported method or malformed body | None                        |
| `TESTRIL_BINDING_REJECTED`  | Testril refused the binding                               | `functionSlug, reason`      |
| `PROVIDER_REFUSED`          | Testril refused an operation                              | `provider, operation, kind` |
| `PROVIDER_UNAVAILABLE`      | MCP request or indexing job failed                        | `provider, operation`       |
| `PROVIDER_INVALID_RESPONSE` | Read returned a next page instead of a complete result    | `provider, operation`       |

`provider` is `testril`. `operation` is one of `initialize`, `bind`, `inspect`,
`materialize`, `read`, or `job`. `field` is `scheme`, `network`, `asset`,
`payTo`, `channel`, `amount`, or `operation`. `functionSlug` is one of the three
functions below. `reason` is `invalid_params`, `function_not_found`,
`unsupported_chain`, or `unknown`. `kind` is `invalid_params`, `state`,
`materialize_holes_taken`, `payment_required`, or `unknown`.
A specific `materialize_holes_taken` refusal without a receipt can request a
fresh quote. An ambiguous payment-required response after submission stops the
attempt.

## Code map and offline tests

- `src/report.mjs` defines the fixed window and shapes data from
  `erc20.token_supply`, `erc20.wallet_counterparties` and
  `aggregator.latest_answer`. The first hour has no previous supply sample.
- `src/fetch.mjs` binds, checks coverage via materialization, follows jobs and
  reads the three datasets. `src/press.mjs` produces the export.
- `src/payments.mjs`, `src/testril.mjs` and `src/wallet.mjs` validate offers,
  construct authorizations and check settlement.
- `src/api.mjs` owns the asset allowlist and streamed MCP relay.
  `public/run-journal.js` owns the saved payment status.
- `test/` contains the synthetic data, fake MCP and wallet peers, and unit
  and browser checks. Install Chromium with `npx playwright install chromium`.

```sh
npm run lint
npm run format:check
npm run build
npm test
npm run test:browser
```
