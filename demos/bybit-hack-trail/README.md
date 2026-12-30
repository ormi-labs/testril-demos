# Bybit hack trail (Feb 2025)

Where did the funds stolen from Bybit go? Trace stETH, mETH and cmETH through
six public addresses on Ethereum from 21 to 28 February 2025 UTC. A time scrubber
over the 192 hours of that window moves an interactive flow graph, an hourly
balance chart and a wallet table together. Per the FBI
([PSA250226](https://www.ic3.gov/PSA/2025/PSA250226)), the theft is attributed
to North Korea (TraderTraitor). The trail follows the staked tokens, not the
plain ETH that made up most of the theft: about 401,346 ETH
([CertiK](https://www.certik.com/skynet-report/bybit-incident-technical-analysis)),
against 90,375 stETH, 8,000 mETH and 15,000 cmETH.

An agent can do this with Testril in twelve queries, with no API key, account,
subscription or custom indexer. Historical Run opens by default. Select **Run
with your Wallet** to produce a live result in the same layout. **Download this
run** exports the displayed data, scope, report and checks, with payment
evidence for live runs. The source ZIP contains the standalone project.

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

## Recorded run

`recordings/historical-run.json` is the recorded Testril run, marked
`metadata.kind: "recorded"`, with a top-level `spentAtoms` of `343566`. The
page shows the real answer and, in the Costs table, the amount this run paid,
without "est.". It also shows "This recorded run paid $0.34 in total for its
quotes." The **Recorded run pending** notice stays hidden.

A fixture, marked `metadata.kind: "fixture"`, is still supported: the page then
shows the **Recorded run pending** notice and the fixture's unpaid
`quotedAtoms` as `$0.33 (est.)`. A fixture with `spentAtoms` or without
`quotedAtoms`, or a real run without `spentAtoms`, is refused. The test fixture
is `test/fixture-recording.json`.

## Costs

The Costs table compares Testril with Ormi Subgraphs, Dune and archive RPC
(Alchemy, QuickNode) for transfers plus hourly balances of stETH, mETH and
cmETH for six addresses over 21-28 Feb 2025 on Ethereum. The competitor rows
and their sources, checked 30 Dec 2026, are in `public/costs.js`. Credit and
compute use is unknown, so none is estimated.

Before paying, the agent gets an itemized quote with the exact USDC amount, and
it pays only that. This recorded run paid $X.XX in total for its quotes. The
page fills in the real amount when the recording has a top-level `spentAtoms`
field, as the live run export does.

## Limits and recovery

Each run has a **$0.50 spending cap** for service charges and a **$0.50 cap**
on new deposits. The fixed deposit funds the charges. Unspent deposit stays
in that run's escrow channel. Only the payer's own wallet can withdraw it, on
Base in two transactions an hour apart (`initiateWithdraw`, then
`finalizeWithdraw` after the 3600 s withdraw delay), paying a little ETH for
gas. The demo has no withdrawal control.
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

## Scope and sources

Chain: Ethereum mainnet (`chain_id: 1`). Window: `2025-02-21T00:00:00Z` to
`2025-03-01T00:00:00Z`. Endpoint: `https://api.testril.si/mcp`.

| Token | Address                                      | Source                                                                                                |
| ----- | -------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| stETH | `0xae7ab96520de3a18e5e111b5eaab095312d7fe84` | [Lido deployed contracts](https://docs.lido.fi/deployed-contracts/)                                   |
| mETH  | `0xd5f7838f5c461feff7fe49ea5ebaf7728bb0adfa` | [Mantle mETH Protocol docs](https://docs.mantle.xyz/meth/components/smart-contracts/staking-meth)     |
| cmETH | `0xe6829d9a7ee3040e1276fa75293bde931859e8fa` | [Mantle cmETH Protocol docs](https://docs.mantle.xyz/meth/components/smart-contracts/restaking-cmeth) |

| Label                | Address                                      | Sources                                                                                                                                                                                                            |
| -------------------- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Bybit: Cold Wallet 1 | `0x1db92e2eebc8e0c075a02bea49a2935bcd2dfcf4` | [Etherscan label](https://etherscan.io/address/0x1db92e2eebc8e0c075a02bea49a2935bcd2dfcf4), [Bybit security incident timeline](https://www.bybit.com/en/learn/this-week-in-bybit/bybit-security-incident-timeline) |
| Bybit Exploiter 1    | `0x47666fab8bd0ac7003bce3f5c3585383f09486e2` | [Etherscan label](https://etherscan.io/address/0x47666fab8bd0ac7003bce3f5c3585383f09486e2)                                                                                                                         |
| Bybit Exploiter 2    | `0xa4b2fd68593b6f34e51cb9edb66e71c1b4ab449e` | [Etherscan label](https://etherscan.io/address/0xa4b2fd68593b6f34e51cb9edb66e71c1b4ab449e), per the FBI: [PSA250226](https://www.ic3.gov/PSA/2025/PSA250226)                                                       |
| Bybit Exploiter 4    | `0x1542368a03ad1f03d96d51b414f4738961cf4443` | [Etherscan label](https://etherscan.io/address/0x1542368a03ad1f03d96d51b414f4738961cf4443), per the FBI: [PSA250226](https://www.ic3.gov/PSA/2025/PSA250226)                                                       |
| Bybit Exploiter 5    | `0xdd90071d52f20e85c89802e5dc1ec0a7b6475f92` | [Etherscan label](https://etherscan.io/address/0xdd90071d52f20e85c89802e5dc1ec0a7b6475f92), per the FBI: [PSA250226](https://www.ic3.gov/PSA/2025/PSA250226)                                                       |
| Bybit Exploiter 55   | `0xbdd077f651ebe7f7b3ce16fe5f2b025be2969516` | [Etherscan label](https://etherscan.io/address/0xbdd077f651ebe7f7b3ce16fe5f2b025be2969516)                                                                                                                         |

Etherscan labels Bybit Exploiter 55 as a contract, so this guide calls the
full set addresses. The run makes twelve binds, two per address, on `erc20.wallet_transfers`
(`params: { wallet, tokens }`, read hour by hour so every transfer belongs to
one UTC hour) and `erc20.token_balance` (`params: { reads: { tokens, owners:
[wallet] }, by: "hour" }`). The flow graph draws transfers between trail addresses
and from them to any other address; the latter are grouped as "Untracked
addresses". A balance row is the balance at the end of its hour.

## How the page reads the data

- Scrubbing sets an hour. Edges show each route's cumulative flow through that
  hour and mark routes that moved funds in it; nodes show balances at the end
  of it. The token filter limits every view to one token.
- Hovering, focusing or selecting a node or route shows its exact amounts,
  label, address and sources. Selecting a trail wallet also picks the wallet
  whose hourly balance the chart draws.
- `src/check.mjs` cross-checks with `BigInt` arithmetic: each transfer counts
  once by `(tx, log_index)`, both addresses of a trail-to-trail transfer report
  it identically, and every hourly balance changes by exactly that hour's
  transfers. stETH is allowed a 0.02% rebase drift in the 12:00 and 13:00 UTC
  hours and a few wei of share rounding.

## Replace the recording

Configure the authorized payer and endpoint in the process environment and use
the capped smoke command below. It writes `live-smoke-run.json` only for a run
with passing cross-checks. Review that export, then copy it over the recording
and regenerate the bundle and ZIP. Move `live-smoke-payments.jsonl` outside the
project directory before another smoke attempt, so an archived journal cannot
be bundled into `public/source.zip`.

```sh
ALLOW_PAID_SMOKE=1 node test/live-smoke.mjs
cp live-smoke-run.json recordings/historical-run.json
npm run build
```

The recording keeps the same schema, so the page needs no other change. Its
`spentAtoms` and `metadata.kind` fields tell the page and tests whether a run
is recorded. The smoke script refuses to start without the opt-in flag,
`TESTRIL_PAYER_KEY` and `TESTRIL_MCP_URL`. It uses the same capped client and
retains unsigned payment intent in a separate local journal. Regenerate the
placeholder recording with `node test/record-fixture.mjs`.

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
`payTo`, `channel`, `amount`, or `operation`. `functionSlug` is
`erc20.wallet_transfers` or `erc20.token_balance`. `reason` is
`invalid_params`, `function_not_found`, `unsupported_chain`, or `unknown`.
`kind` is `invalid_params`, `state`, `materialize_holes_taken`,
`payment_required`, or `unknown`. A specific `materialize_holes_taken` refusal
without a receipt can request a fresh quote. An ambiguous payment-required
response after submission stops the attempt.

## Code map and offline tests

- `src/report.mjs` defines the window, tokens, wallets and binds, and shapes
  the transfers and balances into the view the page draws. `src/check.mjs` is
  the cross-check. `src/timeline.mjs` computes the graph at one hour.
  `src/recording.mjs` validates a dropped-in recording.
- `src/fetch.mjs` binds, checks coverage via materialization, follows jobs and
  reads the datasets. `src/press.mjs` produces the export.
- `src/payments.mjs`, `src/testril.mjs` and `src/wallet.mjs` validate offers,
  construct capped authorizations and check settlement.
- `src/api.mjs` owns the asset allowlist and streamed MCP relay.
  `public/run-journal.js` owns the saved payment status.
- `test/` contains the placeholder data, fake MCP and wallet peers, and unit
  and browser checks. Install Chromium with `npx playwright install chromium`.

```sh
npm run lint
npm run format:check
npm run build
npm test
npm run test:browser
```
