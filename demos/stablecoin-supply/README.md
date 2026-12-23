# Stablecoin supply

USDT and USDC total supply per day on Ethereum for a month, then one day of
USDC: what was minted, what was burned, and the largest flows into and out of
thirteen well-known addresses, labelled by hand in this demo. The page proves
its numbers: the USDC supply change that day must equal mints minus burns, and
two named addresses that moved USDC to each other must report the same amounts
from both ends.

Every number on the page comes live from Testril when you press **Fetch from
Testril**, paid from your own wallet. The first fetch of a new day has Testril
index it; later fetches only read what Testril already indexed.

![Desktop screenshot](docs/screenshot-desktop.png)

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

Working directory: `demos/stablecoin-supply`

```sh
npm ci
npm start
```

Open http://127.0.0.1:4180, press **Connect wallet**, choose a deposit and
press **Fetch from Testril**. The fetch runs in the page:

1. The page keeps a run key in `localStorage` for your wallet address. Your
   wallet signs one USDC deposit into the x402 escrow channel whose
   `payerAuthorizer` is that run key; the run key signs every voucher. A fetch
   of 314 reads asks your wallet once. What is left stays in the channel for
   the next fetch.
2. For each bind the page calls `bind`, asks `materialize` for the whole window
   (Testril charges only for blocks it has not indexed), follows the job, then
   `read`s the window. Calls go through the server's `/mcp` relay, since
   Testril answers no cross-origin requests.
3. The page shows a bar per bind and overall from Testril's job progress
   (`blocks_done` of `blocks_total`, `days_done` of `days_total`) and what was
   paid. Then it draws four headline numbers, supply per day for USDT and USDC,
   the ten largest USDC flows of the named addresses, a table of the top 20,
   and the cross-checks. **Download this run** saves the run as JSON.

The windows follow the moment you press the button, so each new UTC day adds
one day to index. Against production a fetch is 314 reads and about 32,000
rows; one that indexed a new day took 232 seconds and $13.26, one that only
read cost about $0.14. A deposit smaller than a call's price is raised to that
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

`npm test` checks the cross-checks pass on the fixture and fail when a burn is
read as a mint, when supply is in whole dollars instead of raw units, when a day
is missing, or when two named addresses disagree on the USDC between them; that
a fetch asks the wallet for one deposit and pays every call with the run key;
that a refused `materialize` is asked again; that a read naming a next page
stops the fetch; and that a press through the relay ends in the shaped report.
`npm run test:browser` connects a fake wallet, presses the button against the
fake Testril on desktop and mobile, and counts one wallet signature. The
fixture lives in `test/`.

## Subjects and window

- USDT `0xdac17f958d2ee523a2206206994597c13d831ec7` and USDC
  `0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48`, both 6 decimals.
  Every window is computed when you press the button and stated to Testril as
  `from_time` / `to_time`; Testril resolves each end to the first block at or
  after it.

- Supply: the 31 complete UTC days before today, read at each day's last block.
- Mints and burns: yesterday (UTC), so they match the supply rows for the last
  two days. They are the zero address's USDC transfers summed per counterparty:
  a mint is its `sent`, a burn its `received`.
- Flows: each named address's USDC transfers summed per counterparty and hour
  over yesterday, read an hour at a time and summed over the day. A busy address
  has more counterparties in a day than one read serves (Coinbase 10 had 13,537
  hourly rows on 2026-11-17, at most 1,064 in an hour).

The 13 named addresses are fixed in `src/report.mjs`, each with a label this
demo assigns by hand (Testril serves no names for them: none has an ENS primary
name). Each moved USDC on 2026-11-17. Any other address shows shortened hex.

| Subject                         | Address                                      | Note   |
| ------------------------------- | -------------------------------------------- | ------ |
| Circle (USDC issuer)            | `0x55fe002aeff02f77364de339a1292923a15844b8` | verify |
| Coinbase 10                     | `0xa9d1e08c7793af67e9d92fe308d5697fb81d3e43` |        |
| Bitfinex 2                      | `0x77134cbc06cb00b66f4c7e623d5fdbf6777635ec` | verify |
| Uniswap v3 USDC/WETH 0.05% pool | `0x88e6a0c2ddd26feeb64f039a2c41296fcb3f5640` |        |
| Uniswap v3 USDC/USDT 0.01% pool | `0x3416cf6c708da44db2624d63ea0aaef7113527c6` |        |
| Uniswap v4 PoolManager          | `0x000000000004444c5dc75cb358380d2e3de08a90` |        |
| Uniswap Universal Router        | `0x66a9893cc07d91d95644aedd05d03f95e1dba8af` | verify |
| Curve 3pool                     | `0xbebc44782c7db0a1a60cb6fe97d0b483032ff1c7` |        |
| Aave v3 aEthUSDC                | `0x98c23e9d8f34fefb1b7bd6a91b7ff122f4e16f5c` |        |
| Morpho Blue                     | `0xbbbbbbbbbb9cc5e90e3b3af64bdaf62c37eeffcb` |        |
| CoW Protocol settlement         | `0x9008d19f58aabd9ed0d60971565aa8510560ab41` |        |
| 1inch v6 router                 | `0x111111125421ca6dc452d289314280a0f8842a65` |        |
| Balancer v2 Vault               | `0xba12222222228d8ba445958a75a0704d566bf2c8` |        |

## Binds (`src/report.mjs`)

Windows are half-open: the end is the first block or day not included.

| Name               | Function                      | Chain | Params                                                      | Window                  |
| ------------------ | ----------------------------- | ----- | ----------------------------------------------------------- | ----------------------- |
| `supply`           | `erc20.token_supply`          | 1     | `tokens`, `by: day`                                         | 31 days before today    |
| `usdc-mints-burns` | `erc20.wallet_counterparties` | 1     | `swap: { wallet: zero address, tokens: [USDC] }`, `by: day` | yesterday               |
| `usdc-<subject>`   | `erc20.wallet_counterparties` | 1     | `swap: { wallet: subject, tokens: [USDC] }`, `by: hour`     | yesterday, hour by hour |

There is one `usdc-` bind per named address, 15 binds in all.
