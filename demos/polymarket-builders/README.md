# Polymarket builders

One UTC day of Polymarket order-book volume on Polygon by builder code, and how
the conditions that resolved that day paid out. Testril's
`polymarket_clob.builder_volume` counts every `OrderFilled` under the builder
code of the order it filled, so a match counts its maker and taker orders alike
and builder volume adds up to more than the volume traded. The page proves its
numbers: every builder row is for the day, from a named exchange, once per
builder code and exchange, with a fill and a fee no larger than its collateral;
version 1 exchanges credit only the zero code; the leaderboard adds up to the
total; and each resolved condition lists both outcomes once and pays a
denominator equal to the sum of its numerators.

Every number on the page comes live from Testril when you press **Fetch from
Testril**, paid from your own wallet. The first fetch has Testril index the data; later fetches only read
what Testril already indexed.

## Prerequisites

- Node.js 22.13 or later
- A browser wallet (EIP-1193, for example MetaMask) holding USDC on the network
  Testril quotes (Base mainnet for `https://api.testril.si/mcp`)

| Variable          | Purpose                                                    |
| ----------------- | ---------------------------------------------------------- |
| `TESTRIL_MCP_URL` | Testril MCP endpoint; default `https://api.testril.si/mcp` |
| `PORT`            | Local port; default `4180`                                 |

Copy `.env.example` to `.env` to set them. The server holds no keys.

## Run

Working directory: `demos/polymarket-builders`

```sh
npm ci
npm start
```

Open http://127.0.0.1:4180, press **Connect wallet**, choose a deposit and
press **Fetch from Testril**. The fetch runs in the page:

1. The page keeps a run key in `localStorage` for your wallet address. Your
   wallet signs one USDC deposit into the x402 escrow channel whose
   `payerAuthorizer` is that run key; the run key signs every voucher. A fetch
   asks your wallet once. What is left stays in the channel for
   the next fetch.
2. For each bind the page calls `bind`, asks `materialize` for the whole window
   (Testril charges only for blocks it has not indexed), follows the job, then
   `read`s the window. Calls go through the server's `/mcp` relay, since
   Testril answers no cross-origin requests.
3. The page shows a bar per bind and overall from Testril's job progress
   (`blocks_done` of `blocks_total`, `days_done` of `days_total`) and what was
   paid. Then it draws four headline numbers, a builder leaderboard (the top 8 and the rest summed), how the resolved conditions paid out, and four cross-checks. **Download this run** saves the run as JSON.

The windows follow the moment you press the button, so each new UTC day adds
one day to index. A deposit smaller than a call's price is raised to that
price, and your wallet asks again.

## Failures

`src/errors.mjs` exports `describeFailure(error)`, which answers `{code,
details}` for this demo's failures and `undefined` for anything else. Wording is
not an integration API.

| Code                        | Meaning                                                           | Details                       |
| --------------------------- | ----------------------------------------------------------------- | ----------------------------- |
| `TESTRIL_BINDING_REJECTED`  | Testril refused a bind                                            | `{functionSlug, reason}`      |
| `PROVIDER_REFUSED`          | Testril refused `materialize`, `read` or `inspect`                | `{provider, operation, kind}` |
| `PROVIDER_UNAVAILABLE`      | A Testril job failed or was cancelled                             | `{provider, operation}`       |
| `PROVIDER_INVALID_RESPONSE` | A read named a next page; the fetch stops instead of showing part | `{provider, operation}`       |
| `PAYMENT_UNCERTAIN`         | Testril still asked payment after the wallet paid                 | `{provider, operation}`       |

`reason` is `invalid_params`, `function_not_found`, `unsupported_chain` or
`unknown`; `provider` is `testril`; `kind` is Testril's own refusal kind. A
`materialize` refused because another job took its blocks
(`materialize_holes_taken`, or `payment_required` before that release) is asked
again up to three times, then waits for that job or reads.

## Test

```sh
npm test
npx playwright install chromium
npm run test:browser
npm run lint
npm run format:check
```

`npm test` checks the cross-checks pass on the fixture and fail when a builder row is for another day, from an unnamed exchange, read twice, not a 32-byte code, a builder code on a version 1 exchange, or has a fee larger than its collateral; when a condition resolves outside the window, repeats or misses an outcome, pays nothing at all, or pays a denominator that is not the sum of its numerators; and when a leaderboard presents truncated volumes as the whole; that a builder's rows on several exchanges sum into one entry; the shaped headline, leaderboard and payout summary; that a fetch asks the wallet for one deposit and pays every call with the run key; that a refused `materialize` is asked again; that a read naming a next page stops the fetch; and that a press through the relay ends in the shaped report.
`npm run test:browser` connects a fake wallet, presses the button against the fake Testril on desktop and mobile, and counts one wallet signature. The fixture lives in `test/`.

## Subjects and window

Polygon (chain 137), the UTC day before the day of the press (yesterday, 00:00
to 24:00, as `from_time` and `to_time`). Builder volume is one read of the day.
Payouts are read in 24 one-hour chunks, since a day resolves over 20,000
conditions (2026-11-19: 21,556, 43,112 payout rows, the busiest hour 7,222);
the check fails on a payout outside the day's block range.

| Subject                         | Address                                      | Note                        |
| ------------------------------- | -------------------------------------------- | --------------------------- |
| Polymarket CTF Exchange         | `0x4bfb41d5b3570defd03c39a9a4d8de6bd8b8982e` | version 1, no builder codes |
| Polymarket NegRisk CTF Exchange | `0xc5d563a36ae78145c45a50134d48a1215220f80a` | version 1, no builder codes |
| Polymarket exchange (version 2) | `0xe2222d279d744050d28e00520010520000310f59` | emits builder codes; pUSD   |
| ConditionalTokens (CTF)         | `0x4d97dcd97ec945f40cf65f87097ace5ea0476045` |                             |

Builder codes exist only on version 2, so version 1 fills sit under "No builder
code". A builder's rows on several exchanges are summed; the collateral is
USDC.e on version 1 and pUSD on version 2, both 6 decimals and counted as USD.
Payouts are not linked to markets: builder rows carry no condition id. The
largest fills and hourly odds are not shown: one day holds over 500,000 fills
(2026-11-19: 527,296), more than a read can serve until Testril pages them.

## Binds (`src/report.mjs`)

| Name       | Function                               | Chain | Params                          | Window    |
| ---------- | -------------------------------------- | ----- | ------------------------------- | --------- |
| `builders` | `polymarket_clob.builder_volume`       | 137   | `swap.exchanges` (3), `by: day` | yesterday |
| `payouts`  | `conditional_tokens.condition_payouts` | 137   | `conditional_tokens`            | yesterday |
