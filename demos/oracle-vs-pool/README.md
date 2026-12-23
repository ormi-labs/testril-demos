# Oracle vs pool

One week of hourly prices on Ethereum: the ETH/USDC pool on Uniswap v4 next to
the Chainlink ETH/USD feed, with the gap between them, and a heartbeat table
for ETH/USD, BTC/USD and USDC/USD. The page proves its numbers: the pool price,
rebuilt from `sqrt_price_x96` with BigInt math and token decimals applied, must
be within 2% of the Chainlink answer in every hour, and every feed answer must
be positive.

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

Working directory: `demos/oracle-vs-pool`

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
   what was paid. Then it draws four headline numbers, a two-line chart of pool
   price against oracle price with the gap shaded, a three-row feed heartbeat
   table, and three cross-checks. **Download this run** saves the run as JSON.

The window follows the moment you press the button, so each new UTC hour adds
one hour to index. A deposit smaller than a call's price is raised to that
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

`npm test` checks the cross-check passes on the fixture and fails when the pool
price is inverted, when token decimals are left out, when one hour drifts 3%
from the feed, when a feed answer is not positive, or when an hour is missing;
that a fetch asks the wallet for one deposit and pays every call with the run
key; that a refused `materialize` is asked again; that a read naming a next page
stops the fetch; and that a press through the relay ends in the shaped report.
`npm run test:browser` connects a fake wallet, presses the button against the
fake Testril on desktop and mobile, and counts one wallet signature. The fixture
lives in `test/` and is never shown on the page.

## Subjects and window

- Hours: the 168 UTC hours before the hour of the press (`from_time` 168 hours
  before the start of the current hour, `to_time` the start of the current
  hour), each read at the hour's last block.
- The pool is ETH (currency0, 18 decimals) against USDC (currency1, 6
  decimals), so USD per ETH is `sqrt_price_x96² / 2¹⁹² × 10¹²`.
- Feeds answer with 8 decimals.
- The `feeds` bind returns 504 rows (3 feeds × 168 hours); that count is accepted for a one-week hourly view of three majors.

| Subject                         | Address                                                              | Note   |
| ------------------------------- | -------------------------------------------------------------------- | ------ |
| Uniswap v4 PoolManager          | `0x000000000004444c5dc75cb358380d2e3de08a90`                         |        |
| ETH/USDC pool id (0.05%)        | `0x21c67e77068de97969ba93d4aab21826d33ca12bb9f565d8496e8fda8a82ca27` | verify |
| Chainlink ETH/USD feed (proxy)  | `0x5f4ec3df9cbd43714fe2740f5e3616155c5b8419`                         |        |
| Chainlink BTC/USD feed (proxy)  | `0xf4030086522a5beea4988f8ca5b36dbc97bee88c`                         |        |
| Chainlink USDC/USD feed (proxy) | `0x8fffffd4afb6115b954bd326cbe7b4ba576818f6`                         |        |

## Binds (`src/report.mjs`)

Windows are half-open: the end is the first hour not included.

| Name    | Function                   | Chain | Params                  | Window          |
| ------- | -------------------------- | ----- | ----------------------- | --------------- |
| `pool`  | `uniswap_v4.pool_state`    | 1     | `manager`, `pool`, `by` | 168 hours → now |
| `feeds` | `aggregator.latest_answer` | 1     | `feeds`, `by`           | 168 hours → now |
