# V4 Tick Liquidity

Liquidity by price for one ETH/USDC Uniswap v4 pool on Ethereum, rebuilt from
every position edge tick since the pool began, with the current price marked.
The page proves its numbers: net liquidity summed across ticks from the lowest
up to the current tick must equal the pool's in-range liquidity.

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

Working directory: `demos/v4-tick-heatmap`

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
   paid. Then it draws price, tick and in-range liquidity, a histogram of
   liquidity across 60 price buckets with a marker at the current price, a table
   of the 12 busiest edge ticks, and three cross-checks. **Download this run**
   saves the run as JSON.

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

`npm test` checks the cross-check passes on the fixture and fails when an upper
edge is read as added liquidity, when a tick's latest row is missing, when the
pool's tick is off by one spacing, or when a row belongs to another pool; that a
fetch asks the wallet for one deposit and pays every call with the run key; that
a refused `materialize` is asked again; that a read naming a next page stops the
fetch; and that a press through the relay ends in the shaped report.
`npm run test:browser` connects a fake wallet, presses the button against the
fake Testril on desktop and mobile, and counts one wallet signature. The
fixture lives in `test/`.

## Subjects and window

| Subject                | Value                                                                | Note                       |
| ---------------------- | -------------------------------------------------------------------- | -------------------------- |
| Uniswap v4 PoolManager | `0x000000000004444c5dc75cb358380d2e3de08a90`                         |                            |
| ETH/USDC 0.05% pool id | `0x21c67e77068de97969ba93d4aab21826d33ca12bb9f565d8496e8fda8a82ca27` | hash of the pool key below |
| Tick window start      | 2025-01-23T16:16:47Z (block 21688329)                                | verify                     |

- Pool key (hashed to the pool id as `keccak256(abi.encode(currency0, currency1, fee, tickSpacing, hooks))`):
  currency0 native ETH (`0x0000000000000000000000000000000000000000`),
  currency1 USDC (`0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48`), fee 500
  (0.05%), tickSpacing 10, hooks `0x0000000000000000000000000000000000000000`.
- Ticks: from the PoolManager's deployment (2025-01-23T16:16:47Z, at or before
  the pool's initialization) to 00:00 UTC on the day of the press, read in
  168-hour chunks. Times before the pool's initialization have no rows.
- Pool state: the UTC day before the day of the press, read at the day's last
  block.
- Price is USDC per ETH: `1.0001^tick × 10^12`, as ETH has 18 decimals and
  USDC 6.

## Binds (`src/report.mjs`)

Windows end at 00:00 UTC on the day of the press; the end is not included.

| Name         | Function                | Chain | Params                  | Window           |
| ------------ | ----------------------- | ----- | ----------------------- | ---------------- |
| `ticks`      | `uniswap_v4.tick`       | 1     | `manager`, `pool`       | creation → today |
| `pool-state` | `uniswap_v4.pool_state` | 1     | `manager`, `pool`, `by` | yesterday        |

`ticks` is read in chunks of 168 hours.
