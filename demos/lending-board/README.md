# Lending board

Aave v3 rates and utilization per asset on Ethereum, the lifetime liquidations
and flash loans behind them, and how much USDC sits idle in Aave (aToken supply minus variable debt),
Morpho markets and MetaMorpho v1 vaults. The page proves its numbers: variable debt never
exceeds aToken supply, supply rates never exceed borrow rates, rates read as
ray stay plausible, lifetime totals only grow, and Morpho holdings are not
negative.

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

Working directory: `demos/lending-board`

```sh
npm ci
npm start
```

Open http://127.0.0.1:4180, press **Connect wallet**, choose a deposit and
press **Fetch from Testril**. The fetch runs in the page:

1. The page keeps a run key in `localStorage` for your wallet address. Your
   wallet signs one USDC deposit into the x402 escrow channel whose
   `payerAuthorizer` is that run key; the run key signs every voucher. What is
   left stays in the channel for the next fetch. The Aave reserve list reads
   from the pool's creation, so a fetch that indexes it needs a deposit large
   enough to cover it, or the wallet asks again.
2. For each bind the page calls `bind`, asks `materialize` for the whole window
   (Testril charges only for what it has not indexed yet), follows the job,
   then `read`s the window. Calls go through the server's `/mcp` relay, since
   Testril answers no cross-origin requests.
3. The page shows a bar per bind and overall from Testril's job progress and
   what was paid. Then it draws four USDC headline numbers, a stacked bar of
   idle USDC per day, the rate board and the lifetime liquidations and
   flash-loan table, and the cross-checks. **Download this run** saves the run
   as JSON.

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

`npm test` checks the cross-checks pass on the fixture and fail when debt and
supply are swapped, when rates carry nine extra digits or lose nine, when a
lifetime total falls, when Morpho holdings are negative, fractional or empty of
USDC, or when an asset misses the last hour, that a fetch asks the wallet for
one deposit and pays every call with the run key, and that a press through the
relay ends in the shaped report. `npm run test:browser` connects a fake wallet,
presses the button against the fake Testril on desktop and mobile, and counts
one wallet signature. The fixture lives in `test/` and is never shown on the
page.

## Subjects and window

| Subject                                | Address                                                 | Note   |
| -------------------------------------- | ------------------------------------------------------- | ------ |
| Aave v3 Ethereum PoolAddressesProvider | `0x2f39d218133afab8f2b819b1066c7e434ad94e9e`            |        |
| Aave v3 Ethereum Pool (proxy)          | `0x87870bca3f3fd6335c3f4ce8392d69350b4fa4e2`            |        |
| Morpho Blue                            | `0xbbbbbbbbbb9cc5e90e3b3af64bdaf62c37eeffcb`            |        |
| MetaMorpho factory v1.0                | `0xa9c3d3a366466fa809d1ae982fb2c46e5fc41101`            | verify |
| MetaMorpho factory v1.1                | `0x1897a8997241c1cd4bd0698647e4eb7213535c24`            | verify |
| Morpho vault factory v2                | not bound: `in_vaults` covers MetaMorpho v1 vaults only |        |
| USDC (6 decimals)                      | `0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48`            |        |
| USDT (6)                               | `0xdac17f958d2ee523a2206206994597c13d831ec7`            |        |
| WETH (18)                              | `0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2`            |        |
| WBTC (8)                               | `0x2260fac5e5542a773aa44fbcfedf7c193bc2c599`            |        |
| DAI (18)                               | `0x6b175474e89094c44da98b954eedeac495271d0f`            |        |
| wstETH (18)                            | `0x7f39c581f595b53c5cb19bd0b3f8da6c935e2ca0`            |        |
| LINK (18)                              | `0x514910771af9ca656af840dff83e8264ecf986ca`            |        |

The page shows the seven assets above; `reserve-state` names them, and the reserve list counts every Aave reserve.

- Aave state: the 168 UTC hours before 00:00 UTC on the day of the press, read at
  each hour's last block. Rates are APR (the daemon's per-year ray), shown to
  0.01%.
- Aave totals: lifetime sums since the pool's creation. A one-day window (the
  day before the press) is enough, because a read carries each reserve's last
  row from before its window.
- Aave reserve list: from 2022-12-29T14:25:47Z (verify: the timestamp of the
  provider's creation block, 16291000) to 00:00 UTC on the day of the press.
- Morpho: the seven UTC days before the day of the press. "Vault balances" are
  the vaults' idle balance of the token, not their deposits in markets, and
  cover MetaMorpho v1 vaults only (no Vault V2 factory is bound).

## Binds (`src/report.mjs`)

Windows end at 00:00 UTC on the day of the press; the end is not included.

| Name              | Function                     | Chain | Params                                           | Window            |
| ----------------- | ---------------------------- | ----- | ------------------------------------------------ | ----------------- |
| `reserves`        | `aave_v3.reserve_list`       | 1     | `proxy_list`                                     | creation → today  |
| `reserve-state`   | `aave_v3.reserve_state`      | 1     | `pool`, `assets`, `by`                           | 168 hours → today |
| `reserve-totals`  | `aave_v3.reserve_totals`     | 1     | `proxy_list`                                     | 1 day → today     |
| `morpho-holdings` | `morpho_blue.token_holdings` | 1     | `morpho_blue`, `market_list`, `vault_list`, `by` | 7 days → today    |
