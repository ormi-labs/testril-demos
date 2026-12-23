# Wallet lookup

Pick a wallet and see its ENS name, ETH balance and the last seven days of
ERC-20 transfers (USDC, USDT, DAI, WETH) on Ethereum. The page proves its
numbers: every listed transfer must fall inside the window, and every wallet
must have an ENS name and a balance. Testril serves each transfer from the
wallet's side, as `direction` (`in`, `out` or `self`) and `counterparty`.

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

Working directory: `demos/wallet-lookup`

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
   what was paid. Then it draws a wallet picker, ETH balance and transfer
   count, a chart of incoming and outgoing transfers per day, the newest 25
   transfers, and the cross-checks. **Download this run** saves the run as JSON.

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

`npm test` checks the cross-check passes on the fixture and fails when a
transfer does not involve the wallet, an ENS name is empty, or a transfer lies
outside the window, and that raw units display at their decimals; that a fetch
asks the wallet for one deposit and pays every call with the run key; and that a
press through the relay ends in the shaped report.
`npm run test:browser` connects a fake wallet, presses the button against the
fake Testril on desktop and mobile, and counts one wallet signature. The
fixture lives in `test/` and is never shown on the page.

## Subjects and window

- Transfers: the seven UTC days before the day of the press, one
  `transfers-<wallet>` bind per wallet read one day at a time; a transfer's day
  is the read whose resolved block range holds its block, and the check fails
  on a transfer outside the seven reads.
- Balance and ENS name: read over the five minutes before 00:00 UTC on the day
  of the press; the last row is the end of the last day.
- ENS registry `0x00000000000c2e074ec69a0dfb2997ba6c7d2e1e`.
- Tokens: USDC `0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48`, USDT
  `0xdac17f958d2ee523a2206206994597c13d831ec7`, DAI
  `0x6b175474e89094c44da98b954eedeac495271d0f`, WETH
  `0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2`.

| Wallet      | Address                                      | Note   |
| ----------- | -------------------------------------------- | ------ |
| vitalik.eth | `0xd8da6bf26964af9d7eed9e03e53415d37aa96045` |        |
| nick.eth    | `0xb8c2c29ee19d8307cb7255e1cd9cbde883a267d5` | verify |
| brantly.eth | `0x983110309620d911731ac0932219af06091b6744` | verify |

## Binds (`src/report.mjs`)

Windows end at 00:00 UTC on the day of the press; the end is not included.

| Name                     | Function                 | Chain | Params              | Window            |
| ------------------------ | ------------------------ | ----- | ------------------- | ----------------- |
| `ens-<wallet>` (3)       | `ens.primary_name`       | 1     | `registry, address` | 5 minutes → today |
| `balance`                | `native.balance`         | 1     | `owners`            | 5 minutes → today |
| `transfers-<wallet>` (3) | `erc20.wallet_transfers` | 1     | `wallet, tokens`    | 7 days → today    |
