# DEX venue share

Daily share of ETH volume across selected ETH/USDC pools of Uniswap v2, v3,
v4, Curve and Fluid on Ethereum (four Uniswap v3 fee tiers, one pool each for
the others, so shares are of the selected pools, not of each venue), how
Uniswap v3 splits across its fee tiers, and a two-pool comparison of Fluid and
Uniswap v3 in wstETH/ETH. The page proves its numbers: every subject pool must have
rows (a wrong address fails the check), and every priced pool's USDC (or
wstETH) per ETH must sit within 5% of the first pool's price and inside a
broad band (500 to 20,000 USDC per ETH, below 1 wstETH per ETH), which fails
if a pool's ETH side is read from the wrong token column.

Every number on the page comes live from Testril when you press **Fetch from
Testril**, paid from your own wallet. The first fetch has Testril index the data;
later fetches only read what Testril already indexed.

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

Working directory: `demos/dex-venue-share`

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
   what was paid. Then it draws four headline numbers, a stacked share chart
   per day for ETH/USDC with the Uniswap v3 fee-tier table, a stacked share
   chart for wstETH/ETH, the reading notes and the cross-checks. **Download
   this run** saves the run as JSON.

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

`npm test` checks the cross-checks pass on the fixture and fail when v4's
USDC side is read as ETH, when a subject pool address matches no rows, when
Curve's ETH coin index points at USDC, when a venue's price drifts past the
tolerance, when both wstETH pools have their sides swapped, or when a day has
no volume, that leftover basis points go to the largest remainders, that a
fetch asks the wallet for one deposit and pays every call with the run key, and
that a press through the relay ends in the shaped report.
`npm run test:browser` connects a fake wallet, presses the button against the
fake Testril on desktop and mobile, and counts one wallet signature. The
fixture lives in `test/` and is never shown on the page.

## Subjects and window

- Window: the eight UTC days before the day of the press (`from_time` eight
  days before today 00:00 UTC, `to_time` today 00:00 UTC). Each pool function
  is bound to the subject pools below by address, so a read returns rows only
  for them.
- Measure: the ETH side of each pool, paid in plus paid out, in raw 18-decimal
  units. Uniswap v2, v3 and Fluid sort tokens by address, so USDC and wstETH
  are token0 and WETH or the native-ETH sentinel (`0xEeee...`) is token1; v4
  sorts native ETH (address 0) first. These side claims are assumptions to
  check against `fluid_dex.pool_list` and the v4 pool key before fetching.
  `src/report.mjs` records which field holds the ETH side of each pool.
- Curve rows are per coin index and cannot isolate a pair. The Curve series,
  labelled "Curve (all WETH in TricryptoUSDC)", is all WETH volume (coin 2) of
  the TricryptoUSDC pool, including WETH/WBTC exchanges, so its share is not
  ETH/USDC pair volume. Its USDC (coin 0) volume covers all that pool's trades,
  so it is only held to the broad price band, which catches a wrong coin index. Pair-level flow would
  need `curve.exchange`.
- Uniswap v4 and Fluid count native ETH, the others WETH; the demo treats both
  as ETH.
- Shares are of the selected pools: four Uniswap v3 fee tiers, one pool each
  for v2, v4, Curve and Fluid. Other v4 ETH/USDC pool ids are not bound.
- wstETH/ETH is a two-pool comparison of Fluid and Uniswap v3's 0.01% pool.
  Curve stETH/ETH (`0xdc24316b9ae028f1497c275eb9192a3ea0f67022`) is a
  different pair from wstETH/ETH and would fail its price check, so it is
  omitted, and no Uniswap v4 wstETH/ETH pool is included.
- Fluid has two USDC/ETH dex pools; dex 12 carries the trading, while dex 5
  (`0x2886a01a0645390872a9eb99dae1283664b0c524`) had no swap in the eight days
  before 2026-11-20.
- All addresses are lowercase.

| Subject                      | Address                                                              | Note   |
| ---------------------------- | -------------------------------------------------------------------- | ------ |
| Uniswap v4 PoolManager       | `0x000000000004444c5dc75cb358380d2e3de08a90`                         |        |
| Uniswap v2 USDC/WETH pair    | `0xb4e16d0168e52d35cacd2c6185b44281ec28c9dc`                         |        |
| Uniswap v3 USDC/WETH 0.05%   | `0x88e6a0c2ddd26feeb64f039a2c41296fcb3f5640`                         |        |
| Uniswap v3 USDC/WETH 0.3%    | `0x8ad599c3a0ff1de082011efddc58f1908eb6e6d8`                         |        |
| Uniswap v3 USDC/WETH 0.01%   | `0xe0554a476a092703abdb3ef35c80e0d76d32939f`                         | verify |
| Uniswap v3 USDC/WETH 1%      | `0x7bea39867e4169dbe237d55c8242a8f2fcdcc387`                         | verify |
| Uniswap v4 ETH/USDC pool id  | `0x21c67e77068de97969ba93d4aab21826d33ca12bb9f565d8496e8fda8a82ca27` | verify |
| Curve TricryptoUSDC pool     | `0x7f86bf177dd4f3494b841a37e810a34dd56c829b`                         | verify |
| Fluid ETH/USDC dex pool      | `0x836951eb21f3df98273517b7249dceff270d34bf`                         | dex 12 |
| Uniswap v3 wstETH/WETH 0.01% | `0x109830a1aaad605bbf02a9dfa7b0b92ec2fb7daa`                         | verify |
| Fluid wstETH/ETH dex pool    | `0x0b1a513ee24972daef112bc777a5610d4325c9e7`                         | dex 1  |

Also verify token0/token1 of both Fluid pools in `fluid_dex.pool_list` (the
ETH/USDC pool's address and order are the least certain), that ETH is the
token0 side of the v4 pool, and that Curve coin 2 is WETH. The price
cross-check fails on a wrong side.

## Binds (`src/report.mjs`)

Windows are half-open: the end is the first day not included.

| Name         | Function                 | Chain | Params                                 | Window         |
| ------------ | ------------------------ | ----- | -------------------------------------- | -------------- |
| `uniswap-v2` | `uniswap_v2.pool_volume` | 1     | `swap.pool_list` (1 pool), `by`        | 8 days → today |
| `uniswap-v3` | `uniswap_v3.pool_volume` | 1     | `swap.pool_list` (5 pools), `by`       | 8 days → today |
| `uniswap-v4` | `uniswap_v4.pool_volume` | 1     | `swap.manager`, `swap.pools` (1), `by` | 8 days → today |
| `curve`      | `curve.pool_volume`      | 1     | `swap.pool_list` (1 pool), `by`        | 8 days → today |
| `fluid-dex`  | `fluid_dex.pool_volume`  | 1     | `swap.pool_list` (2 pools), `by`       | 8 days → today |

`pool_list` is the array of subject pool addresses, so Testril reads only those
pools without walking a factory. Each read returns one row per pool per day.
