# USDC Depeg Replay

Replay the Chainlink USDC/USD price beside hourly USDC burns and mints on
Ethereum from 10–14 March 2023 UTC. The report shows the lowest price, peak net
burn, and total burned and minted. It checks the hourly supply change against
zero-address transfers wherever a previous supply snapshot exists.

The page opens on **FIXTURE** data from the synthetic test fixture. Its values
and addresses are examples. Historical Run opens by default. Select
**Run with your Wallet** to produce a live result in the shared report layout. **Download this run** exports the displayed data, scope,
report and checks, with payment evidence for live runs. **Download source
(ZIP)** contains the standalone project.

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

## Costs

### Initial materializations

Pricing and cache length are still being finalized. The one-off cost to
index the five-day Ethereum window is modelled at about $4.30. The target is
a 90-day cache. The server currently allows
`extra_cache_days` up to six beyond the included day, for about seven days
total. [The pricing model](https://github.com/ormi-labs/testril-demos/blob/main/docs/demo-strategy.md#8-costs-and-earnings)
estimates 7,200 Ethereum blocks per day. Using the same roughly 36,000 billable
blocks as the initial estimate, 89 extra days × 36,000 blocks × $0.000001 per
block-day gives a modelled extra-retention cost of about $3.20 if 90-day
retention were available.

### Reads to build the demo

About $0.11 is the indicative cost for three reads of the indexed window,
based on a prior production run that took about five seconds. Paul must
approve the pre-index and a new recording run before either is performed. Visitor runs stop at the cap
if coverage lapses.

## Limits and recovery

Each run can authorize at most **0.25 USDC in service charges** and **0.25 USDC
in new deposits**. The fixed deposit funds the charges. Unspent deposit stays
in that run's escrow channel. There is no withdrawal control in the demo.
Each attempt uses a fresh channel and a temporary voucher signer in memory.
The relay checks terms and caps independently: the signed voucher is cumulative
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

After Paul approves and completes the separate pre-index, configure the
authorized payer and endpoint in the process environment and use the capped
smoke command below. It writes `live-smoke-run.json` only for a run with passing
cross-checks. Review that export before copying it, then regenerate the bundle
and ZIP. Archive the local smoke journal before another smoke attempt.

```sh
ALLOW_PAID_SMOKE=1 node test/live-smoke.mjs
cp live-smoke-run.json recordings/historical-run.json
npm run build
```

The smoke script refuses to start without the opt-in flag, `TESTRIL_PAYER_KEY`
and `TESTRIL_MCP_URL`. It uses the same capped client and retains unsigned
payment intent in a separate local journal. Regenerate the offline fixture
with `node test/record-fixture.mjs`.

## Failures

`describeFailure(error)` in `src/errors.mjs` returns a branded
`{ code, details }` descriptor for demo failures. Other errors have no
descriptor.

| Code                        | Meaning                                                   | Detail fields               |
| --------------------------- | --------------------------------------------------------- | --------------------------- |
| `LIMIT_EXCEEDED`            | Quote or authorization exceeds the run limits             | None                        |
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
  construct capped authorizations and check settlement.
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
