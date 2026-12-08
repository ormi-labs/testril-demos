# Omen markets

Prediction markets on Gnosis Chain for 30 days: the markets the Omen factory
created in the window, the buys and sells on each, the funding added, the
outcome tokens each market's pool holds, and the Reality.eth answers that settle
questions. Activity on markets created before the window is counted and left
out: on the 30 days to 2026-11-19 that was 731 of 25,969 trades (1,093 of
44,839 xDAI). The page ranks wxDAI markets by trade volume; markets on other
collateral (for example USDC, 6 decimals) are listed apart, never summed into
the wxDAI total. Reality.eth bonds are in native xDAI. It proves its numbers:
every trade's fee must equal the market's fee on its collateral, no answer may
finalize before it was given, and no pool may hold negative outcome tokens. A
pool's balance must also follow its trades: at a block with trades and no
funding, each outcome moves by the collateral less fee paid in (buy) or the
collateral plus fee paid out (sell) on every outcome, and by the tokens traded
on the traded outcome. The scope is the market's pool, not a trader's
holdings: a trader may sell tokens bought before the window or obtained by
splitting a position, so sells are not matched against buys. A balance read
after tokens sent straight to a market can exceed what its trades leave.

Reality.eth answers are keyed by question id, and none of the five functions
links a market to its question, so answers are listed beside the markets, not
joined to them.

Every number on the page comes live from Testril when you press **Fetch from
Testril**, paid from your own wallet. The first fetch of a new day has Testril
index it; later fetches only read what Testril already indexed.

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

Working directory: `demos/omen-markets`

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
   (Testril charges only for what it has not indexed yet), follows the job, then
   `read`s the window. Calls go through the server's `/mcp` relay, since
   Testril answers no cross-origin requests.
3. The page shows a bar per bind and overall from Testril's job progress and
   what was paid. Then it draws five headline numbers, a bar chart of the
   ten busiest markets, a table of the top 20, a table of settling answers, and
   the cross-checks. **Download this run** saves the run as JSON.

A deposit smaller than a call's price is raised to that price, and your wallet
asks again.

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

`npm test` checks the cross-check passes on the fixture and fails on buys read
as sells, a fee off by 10^2, a pool balance that holds fewer tokens than its
trades leave or is negative, and an answer that finalizes before it was given;
that a trade on a market created before the window is counted and left out; that
the report keeps non-wxDAI collateral out of the wxDAI total; that a fetch asks
the wallet for one deposit and pays every call with the run key; and that a
press through the relay ends in the shaped report.
`npm run test:browser` connects a fake wallet, presses the button against the
fake Testril on desktop and mobile, and counts one wallet signature. The
fixture lives in `test/` and is never shown on the page.

## Subjects and window

Window: the 30 UTC days before the day of the press (`from_time` 30 days before
today 00:00 UTC, `to_time` today 00:00 UTC). Every bind, `markets` included,
reads the window one day at a time. A real fetch was 150 reads and 84,278
rows; the largest read was 2,766 pool balances.

| Subject                              | Address                                      | Note   |
| ------------------------------------ | -------------------------------------------- | ------ |
| Omen FPMM deterministic factory      | `0x9083a2b699c0a4ad06f63580bde2635d26a3eef0` |        |
| Conditional Tokens                   | `0xceafdd6bc0bef976fdcd1112955828e00543c0ce` |        |
| Reality.eth (Realitio) on Gnosis     | `0x79e32ae03fb27b07c89c0c568f80287c01ca2e57` | verify |
| wxDAI (collateral counted in volume) | `0xe91d153e0b41518a2ce8dd3d7944fa863463a97d` |        |

The factory, Conditional Tokens and wxDAI addresses are the well-known Omen
on Gnosis deployments; only the Reality.eth address is
unconfirmed as the instance Omen uses.

## Binds (`src/report.mjs`)

Windows end at 00:00 UTC on the day of the press; the end is not included.

| Name           | Function            | Chain | Params                          | Window          |
| -------------- | ------------------- | ----- | ------------------------------- | --------------- |
| `markets`      | `omen.market_list`  | 100   | `factory`, `conditional_tokens` | 30 days → today |
| `trades`       | `omen.trade`        | 100   | `market_list`                   | 30 days → today |
| `liquidity`    | `omen.liquidity`    | 100   | `market_list`                   | 30 days → today |
| `market_state` | `omen.market_state` | 100   | `market_list`                   | 30 days → today |
| `answers`      | `realitio.answer`   | 100   | `realitio`                      | 30 days → today |

`market_state` is a bind the first plan did not list; the check that no pool
holds negative or too few outcome tokens needs it, at the cost of its credits.
`markets` starts at the chain start so it lists every market that can trade in the
window, not only those created in it. `trades`, `liquidity`, `market_state` and
`answers` are read in chunks of 24 hours.
