# DAO treasuries

What the Uniswap, ENS and Arbitrum DAO treasuries hold, per day: one card per
DAO with its holdings (governance token, USDC, WETH, native ETH, split by
wallet) and a line of the governance token over the window. The page proves its
numbers: for every token and day, the DAO total read over all its wallets must
equal the sum of the same token read one wallet at a time, and no balance may be
negative.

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

Working directory: `demos/dao-treasuries`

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
   what was paid. Then it draws three headline numbers, a line and a holdings
   table per DAO, and the cross-check. **Download this run** saves the run as
   JSON.

The windows follow the moment you press the button.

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

`npm test` checks the cross-check passes on the fixture and fails when one
wallet is one raw unit off on one day, when a wallet's day is missing, when a
native balance is negative, and when the governance token vanishes for a day;
that a fetch asks the wallet for one deposit and pays every call with the run
key; that a refused `materialize` is asked again; that a read naming a next page
stops the fetch; and that a press through the relay ends in the shaped report.
`npm run test:browser` connects a fake wallet, presses the button against the
fake Testril on desktop and mobile, and counts one wallet signature. The
fixture lives in `test/`.

## Subjects and window

- Ethereum (Uniswap, ENS DAO): the 91 UTC days before the day of the press
  (`from_time` 91 days before today 00:00 UTC to `to_time` today 00:00 UTC),
  each read at the day's last block.
- Arbitrum (Arbitrum DAO): the 8 UTC days before the day of the press.
- Per DAO, `<dao>-tokens` reads the three tokens over both wallets,
  `<dao>-tokens-<wallet>` reads them one wallet at a time, and `<dao>-native`
  reads each wallet's native ETH. A token a wallet does not hold has no row.

| DAO          | Wallet              | Address                                      | Note   |
| ------------ | ------------------- | -------------------------------------------- | ------ |
| Uniswap      | Governance Timelock | `0x1a9c8182c09f50c8318d769245bea52c32be35bc` |        |
| Uniswap      | Uniswap Foundation  | `0x3d30b1ab88d487b0f3061f40de76845bec3f1e94` | verify |
| ENS DAO      | DAO Wallet          | `0xfe89cc7abb2c4183683ab71653c4cdc9b02d44b7` |        |
| ENS DAO      | Endowment           | `0x4f2083f5fbede34c2714affb3105539775f7fe64` | verify |
| Arbitrum DAO | DAO Treasury        | `0xf3fc178157fb3c87548baa86f9d24ba38e649b58` | verify |
| Arbitrum DAO | Core Timelock       | `0x34d45e99f7d8c45ed05b5ca72d54bbd1fb3f98f0` | verify |

| Token | Chain    | Address                                      | Decimals |
| ----- | -------- | -------------------------------------------- | -------- |
| UNI   | Ethereum | `0x1f9840a85d5af5bf1d1762f925bdaddc4201f984` | 18       |
| ENS   | Ethereum | `0xc18360217d8f7ab5e7c516566761ea12ce7f9d72` | 18       |
| USDC  | Ethereum | `0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48` | 6        |
| WETH  | Ethereum | `0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2` | 18       |
| ARB   | Arbitrum | `0x912ce59144191c1204e64559fe8253a0e49e6548` | 18       |
| USDC  | Arbitrum | `0xaf88d065e77c8cc2239327c5edb3a432268e5831` | 6        |
| WETH  | Arbitrum | `0x82af49447d8a07e3bd95bd0d56f35241523fbab1` | 18       |

## Binds (`src/report.mjs`)

Windows are half-open: the end is the first day not included.

| Name                            | Function              | Chain | Window          |
| ------------------------------- | --------------------- | ----- | --------------- |
| `uniswap-tokens`                | `erc20.token_balance` | 1     | 91 days → today |
| `uniswap-tokens-timelock`       | `erc20.token_balance` | 1     | 91 days → today |
| `uniswap-tokens-foundation`     | `erc20.token_balance` | 1     | 91 days → today |
| `uniswap-native`                | `native.balance`      | 1     | 91 days → today |
| `ens-tokens`                    | `erc20.token_balance` | 1     | 91 days → today |
| `ens-tokens-dao-wallet`         | `erc20.token_balance` | 1     | 91 days → today |
| `ens-tokens-endowment`          | `erc20.token_balance` | 1     | 91 days → today |
| `ens-native`                    | `native.balance`      | 1     | 91 days → today |
| `arbitrum-tokens`               | `erc20.token_balance` | 42161 | 8 days → today  |
| `arbitrum-tokens-treasury`      | `erc20.token_balance` | 42161 | 8 days → today  |
| `arbitrum-tokens-core-timelock` | `erc20.token_balance` | 42161 | 8 days → today  |
| `arbitrum-native`               | `native.balance`      | 42161 | 8 days → today  |
