# USDC depeg replay

The Chainlink USDC/USD answer for every hour of 10–14 March 2023 on Ethereum,
next to what USDC burned and minted in the same hours, and the addresses that
burned the most. The page proves its numbers: in every hour the USDC supply
change must equal mints minus burns from the zero address's transfers, and the
Chainlink answer must stay between $0.80 and $1.02.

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

Working directory: `demos/usdc-depeg-replay`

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
   what was paid. Then it draws four headline numbers, a timeline of the answer
   above net burns per hour, a table of the biggest burning addresses, and three
   cross-checks. **Download this run** saves the run as JSON.

Each bind is one read: 120 supply rows, 120 answer rows and 122 mint and burn
rows. Against production, a fetch of the indexed span took 5 seconds and $0.11.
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

`npm test` checks the cross-checks pass on the fixture and fail when a burn is
read as a mint, when supply is in whole dollars instead of raw units, when the
answer is read with the wrong decimals, when an hour is missing, or when a mint
and burn row falls outside the replay; that a fetch asks the wallet for one
deposit and pays every call with the run key; that a refused `materialize` is
asked again; that a read naming a next page stops the fetch; and that a press
through the relay ends in the shaped report. `npm run test:browser` connects a
fake wallet, presses the button against the fake Testril on desktop and mobile,
and counts one wallet signature. The fixture lives in `test/` and is never shown
on the page.

## Subjects and window

- USDC `0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48`, 6 decimals.
- Chainlink USDC/USD aggregator `0x8fffffd4afb6115b954bd326cbe7b4ba576818f6`,
  8 decimals. Verify before fetching.
- Hours: the fixed UTC hours `[2023-03-10T00:00:00Z, 2023-03-15T00:00:00Z)`,
  read at each hour's last block. The replay is history, so its windows do not
  follow the press.
- Mints and burns: the zero address's USDC transfers summed per counterparty
  and hour. A mint is the zero address's `sent` to its recipient, a burn its
  `received` from the burner; each row names its hour.

The first hour has no earlier supply row, so 119 hours are cross-checked.

USDC `burn()` emits a transfer from the caller to the zero address, and the
caller is a Circle-controlled minter, so the burning-addresses table lists
those minters, not the exchanges that sent USDC to Circle. On the real replay,
Circle `0x55fe002aeff02f77364de339a1292923a15844b8` burned 99.7% of the
$6.20B.

## Binds (`src/report.mjs`)

Windows are fixed; the end is not included.

| Name               | Function                      | Chain | Params                                                       | Window                        |
| ------------------ | ----------------------------- | ----- | ------------------------------------------------------------ | ----------------------------- |
| `supply`           | `erc20.token_supply`          | 1     | `tokens`, `by: hour`                                         | 2023-03-10T00 → 2023-03-15T00 |
| `usdc-mints-burns` | `erc20.wallet_counterparties` | 1     | `swap: { wallet: zero address, tokens: [USDC] }`, `by: hour` | 2023-03-10T00 → 2023-03-15T00 |
| `usdc-usd-feed`    | `aggregator.latest_answer`    | 1     | `feeds`, `by: hour`                                          | 2023-03-10T00 → 2023-03-15T00 |
