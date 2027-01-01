# Hack Investigation

The Bybit theft, Feb 2025.

Where did the funds stolen from Bybit go? A flow diagram drawn to scale shows
the theft, the conversion, the recovered cmETH, the dispersal across 49 wallets
and, as reported by Bybit's CEO, the laundering outcome. A timeline above it
plays the story: Play and a scrubber fill the diagram in as the money moved, and
a dated list of key events jumps to each one. The page opens on the end state.
A balance chart below the diagram has two tabs, 12 days hourly and the first 3
hours block by block, with a marker at the timeline's position. The wallet
addresses sit under the diagram, with the 49 dispersal wallets in a list. Per the
FBI ([PSA250226](https://www.ic3.gov/PSA/2025/PSA250226)), the theft is
attributed to North Korea (TraderTraitor). Most of it was plain ETH, about
401,346 ETH ([CertiK](https://www.certik.com/skynet-report/bybit-incident-technical-analysis)),
plus 90,375 stETH, 8,000 mETH and 15,000 cmETH.

An agent can do this with Testril in ten binds of three MCP query types, with
no API key, account, subscription or custom indexer. Historical Run opens by
default. Select **Run with your Wallet** to produce a live result in the same
layout. **Download this run** exports the displayed data, scope, report and
checks, with payment evidence for live runs. The source ZIP contains the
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

## Recorded run

`recordings/historical-run.json` is the paid run, marked `metadata.kind: "recorded"`.
The **Recorded run pending** notice stays hidden. A fixture is marked
`metadata.kind: "fixture"` and carries `quotedAtoms` instead. A fixture with
`spentAtoms` or `carriedPayments`, without `quotedAtoms`, or a real run without
`spentAtoms`, is refused. The test fixture is `test/fixture-recording.json`.

The recording holds two payment lists, each unchanged from its journal:

| Field             | Payments                                                                                                                                                                                                                      |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `payments`        | This run's own 22 reads, `spentAtoms` 2,400                                                                                                                                                                                   |
| `carriedPayments` | Earlier materializations of the data this run reads, with their job ids: ETH balances 415,683 (41,228 for `native-core-3h`, 374,455 for `native-all-12d`); token balances 224,524 (`job:1658` to `job:1661`); transfers 2,860 |

The Costs table shows `carriedAtoms` plus `spentAtoms`: 643,067 + 2,400 = 645,467
atoms, $0.65. The 2,400 alone, a cached re-read minutes after the carried
payments, is not the cost of producing the data. Token balances and transfers
were indexed for 21 Feb to 1 Mar, a wider window than the 21-23 Feb read here;
their full charges are included. The earlier run's batched `token-balance-2d`
materialization (13,127, `job:1700`) is not carried: it returned one wallet's
rows, which failed the cross-check, and this run's per-wallet binds do not use
it. `costNote` in the file says the same. Payments are never duplicated across
the two lists.

## Costs

The Costs table compares Testril with Ormi Subgraphs, Dune and archive RPC for
ETH balances of 54 wallets and token transfers and balances of 4 wallets over
21 Feb - 4 Mar 2025 on Ethereum. The competitor rows and their sources, checked
30 Dec 2026, are in `public/costs.js`. Credit and compute use is unknown, so
none is estimated.

Before paying Testril, the agent gets an itemized quote with the exact USDC
amount, and it pays only that. The Testril row on Historical Run is the cost
described under Recorded run. A wallet run shows what it paid, only after it
finishes.

## Limits and recovery

Each run is limited in code: `src/payments.mjs` refuses a quote, a cumulative
voucher or a deposit above 650,000 atoms ($0.65), and the page does not show
that limit. A fixed deposit of 650,000 atoms funds the charges. The limit is
sized for a fully cold run, with nothing indexed yet, from known charges. The
four per-wallet token-balance binds were last paid for 21 Feb to 1 Mar, wider
than the 2 days read, so there are two estimates:

| Charges             | Scaled to the 2 days read (2/8) | As paid, unscaled |
| ------------------- | ------------------------------- | ----------------- |
| Native balances     | 415,683                         | 415,683           |
| Four token balances | 56,131 to 64,694                | 224,524           |
| Four transfer binds | 2,860                           | 2,860             |
| Reads               | 2,400                           | 2,400             |
| **Total**           | **477,074 to 485,637**          | **645,467**       |

The scaled figures ($0.477 to $0.486) assume cost is linear in the window,
which is unverified; 56,131 is the four paid charges scaled, 64,694 prices every
wallet like the dearest. The unscaled total ($0.645467) is a conservative estimate based on known
charges, and the basis for the limit and the deposit, set to the next whole
cent above it. `test/recording.test.mjs` checks both
totals against the limit and the deposit. The cost shown on Historical Run is
645,467 atoms, as described under Recorded run.
Unspent deposit stays
in that run's escrow channel. Only the payer's own wallet can withdraw it, on
Base in two transactions 48 hours apart (`initiateWithdraw`, then
`finalizeWithdraw` after the 172800 s withdraw delay), paying a little ETH for
gas. The demo has no withdrawal control.
Each attempt uses a fresh channel and a temporary voucher signer in memory.
The relay checks terms and limits independently: the signed voucher is cumulative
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

Chain: Ethereum mainnet (`chain_id: 1`). Endpoint: `https://api.testril.si/mcp`.
The run makes ten binds:

| Bind                                                                          | Function                 | Params                                                                 | Window (UTC)          |
| ----------------------------------------------------------------------------- | ------------------------ | ---------------------------------------------------------------------- | --------------------- |
| `native-core-3h`                                                              | `native.balance`         | `owners` of the 5 trail wallets, no `by` (every block)                 | 21 Feb 14:00 to 17:00 |
| `native-all-12d`                                                              | `native.balance`         | `owners` of the 5 trail wallets and 49 dispersal wallets, `by: "hour"` | 21 Feb to 5 Mar 00:00 |
| `token-balance-cold-wallet-1`, `-exploiter-1`, `-exploiter-2`, `-exploiter-4` | `erc20.token_balance`    | one wallet each, `by: "hour"`                                          | 21 to 23 Feb 00:00    |
| `transfers-cold-wallet-1`, `-exploiter-1`, `-exploiter-2`, `-exploiter-4`     | `erc20.wallet_transfers` | `{ wallet, tokens }`, read in four 12-hour chunks                      | 21 to 23 Feb 00:00    |

A balance row is the balance at the end of its block or hour. Rows are
`{ block, owner, balance }` without `by` and `{ hour, owner, balance }` with
`by: "hour"`; `balance` is a decimal wei string. A read may answer in pages:
the request carries `cursor` and the response `next_cursor`. Each page is
quoted and paid on its own, and the fetch follows the cursor to the end.

| Token | Address                                      | Source                                                                                                |
| ----- | -------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| stETH | `0xae7ab96520de3a18e5e111b5eaab095312d7fe84` | [Lido deployed contracts](https://docs.lido.fi/deployed-contracts/)                                   |
| mETH  | `0xd5f7838f5c461feff7fe49ea5ebaf7728bb0adfa` | [Mantle mETH Protocol docs](https://docs.mantle.xyz/meth/components/smart-contracts/staking-meth)     |
| cmETH | `0xe6829d9a7ee3040e1276fa75293bde931859e8fa` | [Mantle cmETH Protocol docs](https://docs.mantle.xyz/meth/components/smart-contracts/restaking-cmeth) |

| Role                | Etherscan label      | Address                                      | Sources                                                                                                                                                                                                      |
| ------------------- | -------------------- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Bybit Cold Wallet 1 | Bybit: Cold Wallet 1 | `0x1db92e2eebc8e0c075a02bea49a2935bcd2dfcf4` | [Etherscan](https://etherscan.io/address/0x1db92e2eebc8e0c075a02bea49a2935bcd2dfcf4), [Bybit security incident timeline](https://www.bybit.com/en/learn/this-week-in-bybit/bybit-security-incident-timeline) |
| Primary Receiver    | Bybit Exploiter 1    | `0x47666fab8bd0ac7003bce3f5c3585383f09486e2` | [Etherscan](https://etherscan.io/address/0x47666fab8bd0ac7003bce3f5c3585383f09486e2)                                                                                                                         |
| DEX Swapper         | Bybit Exploiter 2    | `0xa4b2fd68593b6f34e51cb9edb66e71c1b4ab449e` | [Etherscan](https://etherscan.io/address/0xa4b2fd68593b6f34e51cb9edb66e71c1b4ab449e), per the FBI: [PSA250226](https://www.ic3.gov/PSA/2025/PSA250226)                                                       |
| cmETH Holder        | Bybit Exploiter 4    | `0x1542368a03ad1f03d96d51b414f4738961cf4443` | [Etherscan](https://etherscan.io/address/0x1542368a03ad1f03d96d51b414f4738961cf4443), per the FBI: [PSA250226](https://www.ic3.gov/PSA/2025/PSA250226)                                                       |
| Swap Consolidator   | Bybit Exploiter 5    | `0xdd90071d52f20e85c89802e5dc1ec0a7b6475f92` | [Etherscan](https://etherscan.io/address/0xdd90071d52f20e85c89802e5dc1ec0a7b6475f92), per the FBI: [PSA250226](https://www.ic3.gov/PSA/2025/PSA250226)                                                       |
| Sweeper contract    | Bybit Exploiter 55   | `0xbdd077f651ebe7f7b3ce16fe5f2b025be2969516` | [Etherscan](https://etherscan.io/address/0xbdd077f651ebe7f7b3ce16fe5f2b025be2969516)                                                                                                                         |

The Sweeper contract never holds funds, so it is named once in the Takeover copy
and is not a balance owner. The 49 dispersal wallets are listed in
`src/dispersal.mjs`. Facts that no Testril read provides are in
`src/actors.mjs`, each with its source: the swap venues' ETH proceeds
(Etherscan), the 45 transfers of 3 Mar (Etherscan), the cmETH recovery
([mETH Protocol](https://methprotocol.xyz/blog/announcements/meth-protocol-update-regarding-bybit-security-incident))
and the laundering shares ([The Block](https://www.theblock.co/post/344384/bybit-ceo-says-20-from-1-4-billion-theft-has-gone-dark-as-hackers-swap-to-bitcoin)).
The CEO's 83% bitcoin, 20% untraceable and 3% frozen overlap, so the page shows
them as separate cards, never as ribbons that sum to a whole.

## How the page reads the data

- The timeline (`public/timeline-model.js`) steps through moments, not equal
  slices of time: the start of the recorded window, every block where the theft,
  a recorded transfer or a 10,000 ETH send moved something, then the hours the
  hourly balances or a cited source name. Rows carry blocks, not timestamps,
  so block stops show each block's real UTC time from `public/block-times.js`,
  and later stops show the recorded hour. Each element fills from its own
  recorded series: the Swap Consolidator from its ETH balance, the venues from
  the DEX Swapper's transfers to them, the cmETH Holder from its cmETH receipt
  (`transferMoves` in `src/report.mjs`, from the recording's rows). Events:

  | Event                     | Shown as            | From                                                                                                          |
  | ------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------- |
  | Theft                     | 21 Feb, 14:16       | Block 21895251, Cold Wallet 1's drop, at 14:16:11 UTC                                                         |
  | Swaps                     | 21 Feb, 14:41–15:32 | First transfer into the DEX Swapper, last ETH receipt of the Swap Consolidator                                |
  | Dispersal                 | 21 Feb, 14:56–16:05 | Primary Receiver sends in blocks 21895451 to 21895739, Swap Consolidator sends in blocks 21895789 to 21895793 |
  | cmETH recovered           | 22 Feb, 09:00 hour  | `outside.cmethRecoveredAt` in `src/actors.mjs`, the hour mETH Protocol reports                                |
  | Swap Consolidator empties | 3 Mar, 18:00 hour   | First hourly balance at what it ends with; the drain starts at 15:00 and fills the 8,049 ETH branch           |
  | CEO report                | 4 Mar               | `outside.laundering.reportedOn`; the source gives a date, so no hour is shown                                 |

  Hourly samples are end-of-hour balances, so the 12-day chart's marker for a
  time sits one hour before the sample that shows it; at the start it agrees
  with the flow, which shows nothing moved. Within the 3 hours the marker is
  placed by the block's position in the window; the 3-hour tab is exact.

- `public/block-times.js` holds the UTC time of every block in the 3-hour window
  (21895171 to 21896067), truncated to the minute: a start time, a block every 12 seconds,
  and the four blocks that came 24 seconds after their predecessor.
  They were read once from the public Ethereum RPC node
  `ethereum-rpc.publicnode.com`; the page makes no timestamp requests. Blocks
  outside the window, such as the placeholder fixture's, show only the date.
  Replace that module's contents when the times come from
  `native.wallet_transfers`.

- The balance chart's marker sits on the timeline's position: at the hour on the
  12-day tab, at the block on the 3-hour tab, and absent there once the
  timeline is past the 3 hours. Hovering the chart still only reads values.
- Addresses are in the diagram under each wallet name and in the table below it,
  each linked to Etherscan. The 49 dispersal wallets, from `src/dispersal.mjs`,
  are listed in full under the table, 40 from the Primary Receiver and 9 from
  the Swap Consolidator. **Sources** (closed) lists each wallet's citations.
- The flow diagram is drawn to scale: every bar and ribbon is as tall as its
  amount, with tokens counted one to one against ETH. Narrow screens stack the
  same stages with proportional bars. Selecting a node shows its exact amounts
  and sources.
- The cmETH round trips through `DelayedWithdraw` are shown as a net of zero and
  never added to what was stolen or recovered.
- Dust and address poisoning are listed and excluded: 0.003 stETH of
  unsolicited stETH sent to the Primary Receiver after the theft, and
  zero-value transfers. They never count as stolen funds or leftovers.
- `src/check.mjs` cross-checks with `BigInt` arithmetic: each transfer counts
  once by `(tx, log_index)`; both sides of a transfer between read wallets agree;
  every balance read has every row once; hourly ETH balances match the block by
  block balances at the end of 14:00, 15:00 and 16:00; the ETH Cold Wallet 1 lost
  is exactly what the Primary Receiver gained; 40 + 9 step-downs of 10,000 ETH
  match the 49 listed wallets; each wallet's token balance changes by exactly
  its transfers in every 12-hour chunk (stETH is allowed a 0.02% rebase drift in
  chunks with the 12:00 and 13:00 UTC hours and a few wei of share rounding);
  the cmETH recovered equals the cmETH stolen; and the dust is excluded.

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

The recording keeps the same schema, so the page needs no other change. A run
on a fresh index has no `carriedPayments`, and its cost is `spentAtoms`. Its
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
| `PROVIDER_INVALID_RESPONSE` | Read page cursor invalid, repeated or never ending        | `provider, operation`       |

`provider` is `testril`. `operation` is one of `initialize`, `bind`, `inspect`,
`materialize`, `read`, or `job`. `field` is `scheme`, `network`, `asset`,
`payTo`, `channel`, `amount`, or `operation`. `functionSlug` is
`erc20.wallet_transfers`, `erc20.token_balance` or `native.balance`. `reason` is
`invalid_params`, `function_not_found`, `unsupported_chain`, or `unknown`.
`kind` is `invalid_params`, `state`, `materialize_holes_taken`,
`payment_required`, or `unknown`. A specific `materialize_holes_taken` refusal
without a receipt can request a fresh quote. An ambiguous payment-required
response after submission stops the attempt.

## Code map and offline tests

- `src/report.mjs` defines the windows and binds and shapes the rows into the
  view the page draws. `src/actors.mjs` names the wallets, venues and outside
  facts, `src/dispersal.mjs` lists the 49 wallets and `src/series.mjs` turns
  balance rows into series. `src/check.mjs` is the cross-check.
  `src/recording.mjs` validates a dropped-in recording.
- `src/fetch.mjs` binds, checks coverage via materialization, follows jobs and
  reads the datasets, following page cursors. `src/press.mjs` produces the export.
- `public/timeline-model.js` turns the view into the scrubber's moments and the
  key events. `public/timeline-controls.js` is Play, the scrubber and the event
  list. `public/flow.js` and `public/flow-stack.js` each return their drawing and
  an `update(progress)` that the timeline calls. `public/timeline-chart.js` draws
  the balance chart and its marker.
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

The timeline and addresses have unit tests (`test/timeline.test.mjs`) and
browser tests for the end state, Play, event jumps, the chart marker, the
address table and overlaps at 1024, 1280, 1600 and 390 px.
