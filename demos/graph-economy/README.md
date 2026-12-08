# Graph economy

One week of The Graph on Arbitrum: which indexers earned the most indexing
rewards, how much of that went to their delegators, how large each indexer's
delegation pool is, and how many query fees the network collected in each Graph
epoch. The page proves its numbers: on every reward row indexer plus delegator
rewards must equal the amount, and per-indexer rewards must add up to the totals.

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

Working directory: `demos/graph-economy`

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
   what was paid. Then it draws four headline numbers, query fees per epoch as
   bars, a table of the top 10 indexers by rewards with delegators' cut,
   delegation pool and delegator yield, and the cross-check. **Download this
   run** saves the run as JSON.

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

`npm test` checks the cross-check passes on the fixture and fails when an
indexer share is in whole GRT instead of wei, when a reward log is counted
twice, or when a delegator holds more shares than the pool; that the shaped
report ranks indexers, takes each pool from the last delegation row, credits a
reward to the indexer its row names and subtracts undelegations; that a fetch
asks the wallet for one deposit and pays every call with the run key; that a
refused `materialize` is asked again; that a read naming a next page stops the
fetch; and that a press through the relay ends in the shaped report.
`npm run test:browser` connects a fake wallet, presses the button against the
fake Testril on desktop and mobile, and counts one wallet signature. The
fixture lives in `test/`.

## Subjects and window

All amounts are wei of GRT (18 decimals). The contracts are The Graph Horizon
deployment on Arbitrum One (chain 42161). Each address was read from the
protocol's Controller (`0x0a8491544221dd212964fbb96487467291b2c97e`) with
`getContractProxy`, and the RewardsManager's `subgraphService()` returns the
SubgraphService below.

| Subject         | Address                                      | Note                                    |
| --------------- | -------------------------------------------- | --------------------------------------- |
| HorizonStaking  | `0x00669a4cf01450b64e8a2a20e9b1fcb71e61ef03` | Controller `Staking`                    |
| EpochManager    | `0x5a843145c43d328b9bb7a4401d94918f131bb281` | Controller `EpochManager`               |
| RewardsManager  | `0x971b9d3d0ae3eca029cab5ea1fb0f72c85e6a525` | Controller `RewardsManager`             |
| SubgraphService | `0xb2bb92d0de618878e438b55d5846cfecd9301105` | named by RewardsManager.subgraphService |
| GraphPayments   | `0x7aae8ae011927bc36cb4d0d3e81f2e6e30dae06d` | Controller `GraphPayments`              |

Window: the seven UTC days before the day of the press (`from_time` seven days
before today 00:00 UTC, `to_time` today 00:00 UTC), read in eight-hour chunks.

## Binds (`src/report.mjs`)

Windows end at 00:00 UTC on the day of the press; the end is not included.

| Name               | Function                         | Chain | Params                                                            | Window         |
| ------------------ | -------------------------------- | ----- | ----------------------------------------------------------------- | -------------- |
| `indexing-rewards` | `graph_network.indexing_rewards` | 42161 | `rewards_manager`, `subgraph_service`, `staking`, `epoch_manager` | 7 days → today |
| `delegation`       | `graph_network.delegation`       | 42161 | `staking`, `epoch_manager`                                        | 7 days → today |
| `query-fees`       | `graph_network.query_fees`       | 42161 | `staking`, `subgraph_service`, `graph_payments`, `epoch_manager`  | 7 days → today |

Each bind is read in chunks of eight hours.
