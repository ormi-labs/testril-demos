# ETH staking scoreboard

Daily staked ether on Ethereum for a quarter: Lido's pooled ether and its V3
stVaults, Binance's wBETH, EigenLayer's strategies, and Lido's stMATIC
shrinking. The page proves its inputs: every series covers every day with raw
integer amounts in wei, Lido's total equals pooled ether plus stVault ether, and
the wBETH exchange rate stays at or above 1 ETH. Two checks are heuristics, not
contract guarantees: stVault ether below pooled ether, and a wBETH rate that
never falls. A real slashing event would fail the page.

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

Working directory: `demos/eth-staking-scoreboard`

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
   what was paid. Then it draws four headline numbers, four line charts (stETH,
   stVaults, wBETH, stMATIC), a table of five rows and the cross-check.
   **Download this run** saves the run as JSON.

The window follows the moment you press the button.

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

`npm test` checks the cross-check passes on the fixture and fails on a missing
day, an amount in whole units instead of wei (Lido, wBETH, stMATIC), stVault
ether above pooled ether and a falling wBETH rate; that a fetch asks the wallet
for one deposit and pays every call with the run key; that a refused
`materialize` is asked again; that a read naming a next page stops the fetch;
and that a press through the relay ends in the shaped report.
`npm run test:browser` connects a fake wallet, presses the button against the
fake Testril on desktop and mobile, and counts one wallet signature. The
fixture lives in `test/`.

## Subjects and window

Window: the 91 UTC days before the day of the press (`from_time` 91 days before
today 00:00 UTC, `to_time` today 00:00 UTC), each read at its last block, so
the last day is yesterday. EigenLayer's `eigenlayer.strategy_underlying` is sparse:
a strategy has no row before it is whitelisted or while its shares are zero.
EigenLayer amounts are in each strategy's own token units and cannot be added,
so the page validates them and shows only the number of strategies in the
table.

| Subject                    | Address                                      | Note   |
| -------------------------- | -------------------------------------------- | ------ |
| Lido stETH                 | `0xae7ab96520de3a18e5e111b5eaab095312d7fe84` |        |
| Binance wBETH              | `0xa2e3356610840701bdf5611a53974510ae27e2e1` |        |
| Lido stMATIC               | `0x9ee91f9f426fa633d227f7a9b000e28b9dfd8599` |        |
| EigenLayer StrategyManager | `0x858646372cc42e1a627fce94aa7a7033e7cf075a` |        |
| Lido VaultHub              | `0x1d201be093d847f6446530efb0e8fb426d176709` | verify |

`vault_hub_from_block` (24000000) is also a placeholder: verify before
fetching. Below it `vault_ether` is 0. The fixture uses the real mainnet EigenLayer strategy
addresses for stETH (`0x93c4b944d05dfe6df7645a86cd2206016c51564d`), rETH
(`0x1bee69b7dfffa4e2d53c2a2df135c388ad25dcd2`) and cbETH
(`0x54945180db7943c0ed0fee7edab2bd24620256bc`) with invented amounts; a real
fetch reads them from `eigenlayer.strategy_list`.

## Binds (`src/report.mjs`)

Windows are half-open: the end day is not included.

| Name         | Function                         | Chain | Params                                             | Window          |
| ------------ | -------------------------------- | ----- | -------------------------------------------------- | --------------- |
| `lido`       | `lido.pooled_ether`              | 1     | `steth`, `vault_hub`, `vault_hub_from_block`, `by` | 91 days → today |
| `wbeth`      | `wbeth.staked_ether`             | 1     | `wbeth`, `by`                                      | 91 days → today |
| `stmatic`    | `lido.pooled_matic`              | 1     | `st_matic`, `by`                                   | 91 days → today |
| `eigenlayer` | `eigenlayer.strategy_underlying` | 1     | `strategy_list`, `by`                              | 91 days → today |
