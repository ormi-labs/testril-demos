# Bybit Hack Trail

Follows the stolen funds of the February 2025 Bybit hack, hop by hop, from publicly attributed wallets: a hop graph, an hourly ETH balance line per wallet, a wallet table, and a cross-check of the numbers. The page states only what the chain shows.

Every number on the page comes live from Testril when you press **Fetch from
Testril**, paid from your own wallet. The first fetch has Testril index the
data; later fetches only read what Testril already indexed.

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

Working directory: `demos/bybit-hack-trail`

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
   what was paid. Then it draws four headline numbers, a hop graph of at most 10
   wallets, six balance lines, a table of the wallets and the cross-check.
   **Download this run** saves the run as JSON.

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

`npm test` checks the cross-checks pass on the fixture and fail on the breaks
in `test/report.test.mjs`; that a fetch asks the wallet for one deposit and pays
every call with the run key; that a refused `materialize` is asked again; that a
read naming a next page stops the fetch; and that a press through the relay ends
in the shaped report. `npm run test:browser` connects a fake wallet, presses the
button against the fake Testril on desktop and mobile, and counts one wallet
signature. The fixture lives in `test/` and is never shown on the page.

## Subjects and window

Ethereum, the eight fixed UTC days 2025-02-21T00:00:00Z to 2025-03-01T00:00:00Z (the hack was 2025-02-21). The window is history, so it does not follow the press. Tokens: stETH, mETH, cmETH.

| Wallet             | Address                                      | Note                        |
| ------------------ | -------------------------------------------- | --------------------------- |
| Bybit cold wallet  | `0x1db92e2eebc8e0c075a02bea49a2935bcd2dfcf4` | Source of the funds; verify |
| Exploiter          | `0x47666fab8bd0ac7003bce3f5c3585383f09486e2` | Publicly attributed; verify |
| Wallet 0xa4b2…449e | `0xa4b2fd68593b6f34e51cb9edb66e71c1b4ab449e` | Verify before fetching      |
| Wallet 0xbdd0…9516 | `0xbdd077f651ebe7f7b3ce16fe5f2b025be2969516` | Verify before fetching      |
| Wallet 0x0fa0…6d2e | `0x0fa09c3a328792253f8dee7116848723b72a6d2e` | Verify before fetching      |
| Wallet 0x1542…0d04 | `0x1542368a03ad1f03d96d51b414f4a2d6d2fe0d04` | Verify before fetching      |

Token addresses (verify): stETH `0xae7ab96520de3a18e5e111b5eaab095312d7fe84`, mETH `0xd5f7838f5c461feff7fe49ea5ebaf7728bb0adfa`, cmETH `0xe6829d9a7ee3040e1276fa75293bde931859e8fa`.

## Binds

Declared in `src/report.mjs`, one trio per wallet (18 binds).

| Bind                         | Function                                        | Window                                                                           |
| ---------------------------- | ----------------------------------------------- | -------------------------------------------------------------------------------- |
| `transfers-<wallet>` (6)     | `erc20.wallet_transfers`, the three tokens      | 2025-02-21T00:00:00Z to 2025-03-01T00:00:00Z, read hour by hour (192 reads each) |
| `token-balance-<wallet>` (6) | `erc20.token_balance` by hour, the three tokens | 2025-02-21T00:00:00Z to 2025-03-01T00:00:00Z                                     |
| `balance-<wallet>` (6)       | `native.balance` by hour                        | 2025-02-21T00:00:00Z to 2025-03-01T00:00:00Z                                     |

A transfer row carries its block, not a time, so a transfer's hour is the hourly read whose resolved block range holds its block.

## Cross-check

`check` in `src/check.mjs` uses BigInt throughout and throws on a failure:

- A transfer is keyed by transaction and log index, so one read from both its sender's and recipient's wallet counts once; a repeat inside one wallet fails.
- A transfer between two trail wallets must appear, identical, on both sides.
- A wallet's token balance, read at the last block of each hour, changes from one hour to the next by exactly the wallet's transfers in the later hour (inflows minus outflows, per token). stETH may differ by 2 wei per transfer and 1 wei per hour for share rounding (other holders' deposits move a balance by a wei: the cold wallet gained 1 wei at 2025-02-21T08 with no transfer), plus up to 0.02% of the balance in the 12:00 and 13:00 UTC hours, which hold the rebase. The first hour's balance is the starting point.
- A transfer's block must lie in one of its wallet's hourly reads.
- Balance rows must lie inside the hour window, once per hour and token.

Native ETH moves emit no ERC-20 transfer, so hourly ETH balances are only charted and window-checked, not reconciled. The roughly 401,000 ETH taken in the hack was native ETH and is not in the transfers; the headline counts stETH, mETH and cmETH separately.
