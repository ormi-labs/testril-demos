# New venue flow

Daily volume per token for 1inch Aqua, a newer venue, over eight days, on
Ethereum and Base. Each chain gets one bar chart per token (small multiples, because token amounts
have different scales and cannot share an axis), with a table of window totals.
The page proves its numbers: counts and amounts are non-negative integers, no token-day is
counted twice, every day lies in the window, and every row has a positive count
and amount (a row exists only when something moved).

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

Working directory: `demos/new-venue-flow`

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
   what was paid. Then it draws two headline counts, a bar chart per
   token for each venue, a table of window totals, and the cross-checks. **Download this run** saves the run as JSON.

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

`npm test` checks the cross-check passes on the fixture and fails on a
negative amount, a zero count or amount, a token-day counted twice, a day
outside the window, and an amount in decimal instead of raw units, and that
amounts of 6- and 18-decimal tokens are scaled apart; that a fetch asks the
wallet for one deposit and pays every call with the run key; and that a press
through the relay ends in the shaped report.
`npm run test:browser` connects a fake wallet, presses the button against the
fake Testril on desktop and mobile, and counts one wallet signature. The
fixture lives in `test/` and is never shown on the page.

## Subjects and window

- The eight UTC days before the day of the press (`from_time` eight days before
  today 00:00 UTC, `to_time` today 00:00 UTC); the end is not included.
- Amounts are raw token units, never priced, so each token has its own scale.
  Tokens missing from the table in `src/report.mjs` show as a shortened address
  in raw units.

| Subject                                   | Address                                      | Note                                            |
| ----------------------------------------- | -------------------------------------------- | ----------------------------------------------- |
| 1inch Aqua registry (same on both chains) | `0x1111113ccf1426a8e30e2bff5e005d929bf6a90a` | the public-launch registry in 1inch's Aqua docs |

## Binds (`src/report.mjs`)

| Name            | Function           | Chain | Params                | Window         |
| --------------- | ------------------ | ----- | --------------------- | -------------- |
| `aqua-ethereum` | `aqua.push_volume` | 1     | `swap.registry`, `by` | 8 days → today |
| `aqua-base`     | `aqua.push_volume` | 8453  | `swap.registry`, `by` | 8 days → today |
