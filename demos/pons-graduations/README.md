# Pons graduations

A launch funnel for the Pons token launch factory on Robinhood Chain: how many
tokens launched on bonding curves, how many graduated into Uniswap v4 pools,
and how the fees swept from those pools split between creator, buyback and
protocol, over the last 7 days. The page proves its fees: each token's fee rows
must carry the same sweep count and creator, buyback and protocol amounts as the
sum of its individual sweeps, with one fee row per token per day.

Tokens launched before the window graduate, sweep fees and trade inside it, so
the page no longer checks that every graduated token was launched, that every
token with swept fees graduated, or that every traded curve was launched. The
graduation rate is the share of the week's launches that graduated the same
week.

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

Working directory: `demos/pons-graduations`

```sh
npm ci
npm start
```

Open http://127.0.0.1:4180, press **Connect wallet**, choose a deposit and
press **Fetch from Testril**. The fetch runs in the page:

1. The page keeps a run key in `localStorage` for your wallet address. Your
   wallet signs one USDC deposit into the x402 escrow channel whose
   `payerAuthorizer` is that run key; the run key signs every voucher. What is
   left stays in the channel for the next fetch.
2. For each bind the page calls `bind`, asks `materialize` for the whole window
   (Testril charges only for what it has not indexed yet), follows the job,
   then `read`s the window. Calls go through the server's `/mcp` relay, since
   Testril answers no cross-origin requests.
3. The page shows a bar per bind and overall from Testril's job progress and
   what was paid. Then it draws four headline numbers, a launched / graduated /
   fees-swept funnel, fees swept per day, a table of the twelve pools with the
   most fees, and the fee cross-check. **Download this run** saves the run as
   JSON.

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

`npm test` checks the cross-check passes on the fixture, also when a token
launched before the window graduates and sweeps fees in it, and fails when a
fee amount is in ether instead of raw units, when fee rows move an amount from
creator to protocol, when a sweep is missing, and when a sweep is counted
twice, that a fetch asks the wallet for one deposit and pays every call with the
run key, and that a press through the relay ends in the shaped report.
`npm run test:browser` connects a fake wallet, presses the button against the
fake Testril on desktop and mobile, and counts one wallet signature. The
fixture lives in `test/` and is never shown on the page.

## Subjects and window

Chain id `4663` is Robinhood Chain mainnet. The factory, hook and position
manager come from testril's DefiLlama card for Pons v2. The `pool_manager` param of
`pons.graduated_pool_list` is the Uniswap v4 position manager, whose
`positionInfo` turns a graduated position into its pool id.

| Subject                                    | Address                                      | Note                                         |
| ------------------------------------------ | -------------------------------------------- | -------------------------------------------- |
| Pons launch factory                        | `0x7ed598bcef8bd9edd8c97a195c6d13f40801ec7e` | deployed at block 26,841,846                 |
| Pons meme hook                             | `0xe5e702641ea86f4ae6cc3cdaed2b886f976be044` | the only `PoolFeesSwept` emitter used        |
| Uniswap v4 position manager (positionInfo) | `0x58daec3116aae6d93017baaea7749052e8a04fa7` | `pool_manager` of `pons.graduated_pool_list` |

- Period: the 7 UTC days before the day of the press (`from_time` 7 days before
  today 00:00 UTC, `to_time` today 00:00 UTC). Every bind covers exactly this
  period, so the cross-check compares like with like.
- Launches are read 4 hours at a time: the busiest hour measured in the
  91 days before November 2026 launched 1,455 curves, so 4 hours stays under a
  read's 8,000 rows; 16 six-hour reads, all from 2026-08-30 to 09-15, passed it.
- Fee amounts are raw units of each token's pair token, and the page sums them
  as ETH. That holds only for curves paired with the native coin: in the week to
  2026-11-20, 4,287 of 5,054 launches were, and 767 paired with 30 other tokens.
  Tokens launched before the window can't be told apart without reading every
  curve since the factory's creation, so the ETH totals overstate fees until
  Testril can join a fee row to its curve's pair token.

## Binds (`src/report.mjs`)

Windows end at 00:00 UTC on the day of the press; the end is not included.

| Name             | Function                   | Chain | Params                                        | Window         |
| ---------------- | -------------------------- | ----- | --------------------------------------------- | -------------- |
| `launches`       | `pons.curve_list`          | 4663  | `factory`                                     | 7 days → today |
| `graduations`    | `pons.graduated_pool_list` | 4663  | `factory`, `pool_manager`                     | 7 days → today |
| `curve-volume`   | `pons.curve_volume`        | 4663  | `swap.curve_list`, `by`                       | 7 days → today |
| `pool-fees`      | `pons.pool_fees`           | 4663  | `swap.hook`, `swap.graduated_pool_list`, `by` | 7 days → today |
| `pool-fee-sweep` | `pons.pool_fee_sweep`      | 4663  | `hook`, `graduated_pool_list`                 | 7 days → today |

`pons.pool_fee_sweep` is a fifth bind beyond the four functions the demo is
about. The spec's check that creator, buyback and protocol amounts equal the
sweep total cannot be made because `PoolFeesSwept` emits no total, so the demo
instead cross-checks each token's `pons.pool_fees` sums against its individual
sweeps.
