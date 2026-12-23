# Lending Board

Lending Board compares Aave v3 rates, utilisation, lifetime liquidations and
flash loans with idle USDC across Aave, Morpho Blue and MetaMorpho v1 on
Ethereum. It uses four Testril MCP Functions and pays per query in Base USDC
using x402. The Historical Run opens on **FIXTURE** data generated from the
synthetic test inputs.

## Run locally

Working directory: `demos/lending-board`. Use Node.js 22.13 or later.

```sh
npm ci
npm start
```

Open http://127.0.0.1:4180. **Run with your Wallet** uses an EIP-1193 wallet with
Base USDC, a fixed 11 USDC deposit, and a hard 11 USDC service-charge cap per
run. The browser verifies the Base network, USDC contract, Testril Safe, channel
terms and cumulative amount before signing. The local and hosted relays
validate the same terms and enforce both caps on payment envelopes. The browser
sends MCP requests to the same-origin relay. `TESTRIL_MCP_URL` defaults to
`https://api.testril.si/mcp`, and `PORT` defaults to 4180.

Each attempt creates a fresh escrow channel and holds its temporary voucher
key in memory. Unused funds remain in that attempt's escrow channel. The demo
does not withdraw or recycle the balance. Before submitting each signature the
browser saves the payment intent in local storage. If settlement is unknown,
it stops and checks the saved status after reload. Check wallet settlement
before using **Discard this attempt**. Discarding acknowledges the saved
uncertainty and does not reverse a payment.

**Download this run** saves JSON with the report, raw inputs, scope, and any
payment evidence. **Download source (ZIP)** contains the standalone demo
including tests and the recording. To regenerate the fixture use
`node test/record-fixture.mjs`. To replace it after a separately authorized,
successful live run, download that run and use:

```sh
cp ~/Downloads/lending-board-run.json recordings/historical-run.json
npm run format
npm run build
```

The page gets the run window and FIXTURE marker from the recording. Check any
replacement for public-safe data before publishing it. Use **Historical Run**
to download the resulting recording.

## Subjects and window

The domain addresses below are Ethereum mainnet. The payment token is on Base. The start for the reserve
list is the provider deployment at block 16,291,071, 2022-12-29 14:40:11 UTC.
The previous 16,291,000 marker was 2022-12-29 14:25:47 UTC and had no provider
bytecode. The Pool proxy was created separately at 16,291,127. The bind uses
the PoolAddressesProvider for discovery. There is no separate protocol data
provider parameter or hardcoded address. Morpho Vault V2 is outside the bound
scope. The two MetaMorpho v1 factories are both included.

| Address                                      | Protocol / role               | Official reference and Ethereum view evidence       | Deployment block                                                                                               | Change                             |
| -------------------------------------------- | ----------------------------- | --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| `0x2f39d218133afab8f2b819b1066c7e434ad94e9e` | Aave v3 PoolAddressesProvider | Aave, `getPool()` returned the listed Pool          | [16,291,071](https://eth.blockscout.com/tx/0x75fb6e6be55226712f896ae81bbfc86005b2521adb7555d28ce6fe8ab495ef73) | Start corrected, address unchanged |
| `0x87870bca3f3fd6335c3f4ce8392d69350b4fa4e2` | Aave v3 Pool proxy            | Aave, `getReservesList()` included all seven assets | [16,291,127](https://eth.blockscout.com/tx/0xf2089a3c2a24f512214691c5a51dd57d1a5545758486360f3a1e24547723525d) | Unchanged                          |
| `0xbbbbbbbbbb9cc5e90e3b3af64bdaf62c37eeffcb` | Morpho Blue                   | Morpho, `owner()` returned the Morpho DAO Safe      | [18,883,124](https://eth.blockscout.com/tx/0xba6a2e752ff5caee49cd4f69825ca00e47abc827ae51e7bda5c3ad56eae053b3) | Unchanged                          |
| `0xa9c3d3a366466fa809d1ae982fb2c46e5fc41101` | MetaMorpho factory v1.0       | Morpho, `MORPHO()` returned Morpho Blue             | [18,925,584](https://eth.blockscout.com/tx/0x05504ab1f9d86603298083de89f7a07e3be7633e354c78a626a11f06ad71efca) | Unchanged                          |
| `0x1897a8997241c1cd4bd0698647e4eb7213535c24` | MetaMorpho factory v1.1       | Morpho, `MORPHO()` returned Morpho Blue             | [21,439,510](https://eth.blockscout.com/tx/0x4c19401df000d3bbc3fe364049c93913e0aa350e0cbb7d01dd9f27aaa2c512e9) | Unchanged                          |
| `0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48` | USDC reserve asset            | Aave / Circle, `decimals()` = 6 and listed by Pool  | [6,082,465](https://eth.blockscout.com/tx/0xe7e0fe390354509cd08c9a0168536938600ddc552b3f7cb96030ebef62e75895)  | Unchanged                          |
| `0xdac17f958d2ee523a2206206994597c13d831ec7` | USDT reserve asset            | Aave, `decimals()` = 6 and listed by Pool           | [4,634,748](https://eth.blockscout.com/tx/0x2f1c5c2b44f771e942a8506148e256f94f1a464babc938ae0690c6e34cd79190)  | Unchanged                          |
| `0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2` | WETH reserve asset            | Aave, `decimals()` = 18 and listed by Pool          | [4,719,568](https://eth.blockscout.com/tx/0xb95343413e459a0f97461812111254163ae53467855c0d73e0f1e7c5b8442fa3)  | Unchanged                          |
| `0x2260fac5e5542a773aa44fbcfedf7c193bc2c599` | WBTC reserve asset            | Aave, `decimals()` = 8 and listed by Pool           | [6,766,284](https://eth.blockscout.com/tx/0xdaaa0b08e0fa932ebf1ebc9ed2de9a6eb4db3f03c77e9ed937d9c9a3a49e2b81)  | Unchanged                          |
| `0x6b175474e89094c44da98b954eedeac495271d0f` | DAI reserve asset             | Aave, `decimals()` = 18 and listed by Pool          | [8,928,158](https://eth.blockscout.com/tx/0x495402df7d45fe36329b0bd94487f49baee62026d50f654600f6771bd2a596ab)  | Unchanged                          |
| `0x7f39c581f595b53c5cb19bd0b3f8da6c935e2ca0` | wstETH reserve asset          | Aave, `decimals()` = 18 and listed by Pool          | [11,888,477](https://eth.blockscout.com/tx/0xaf2c1a501d2b290ef1e84ddcfc7beb3406f8ece2c46dee14e212e8233654ff05) | Unchanged                          |
| `0x514910771af9ca656af840dff83e8264ecf986ca` | LINK reserve asset            | Aave, `decimals()` = 18 and listed by Pool          | [4,281,611](https://eth.blockscout.com/tx/0x5488510df045770efbff57f25d0c6d2c1404d58c1199b21eb8dc5072b22d91d7)  | Unchanged                          |
| `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913` | Base USDC payment token       | Circle, Base RPC `decimals()` = 6                   | [2,797,221](https://basescan.org/block/2797221) (Base)                                                         | Unchanged from template            |

Official references: [Aave address book][aave], [Morpho deployment list][morpho],
[MetaMorpho factory source][metamorpho], [Morpho governance][morpho-dao] and
[Circle token addresses][circle]. Public Ethereum RPC
(`ethereum-rpc.publicnode.com`, fallback `eth.drpc.org`) confirmed nonempty
`eth_getCode` at each listed block and empty code at the preceding block.
`eth_getBlockByNumber` confirmed timestamps and `eth_call` ran the views
listed above. Base RPC confirmed the payment token bytecode boundary (`base.drpc.org`)
and six decimals (`base-rpc.publicnode.com`). Explorer creation records are linked in the table.

[aave]: https://github.com/bgd-labs/aave-address-book/blob/main/src/AaveV3Ethereum.sol
[morpho]: https://docs.morpho.org/developers/contracts/addresses/
[metamorpho]: https://github.com/morpho-org/metamorpho/blob/main/src/MetaMorphoFactory.sol
[morpho-dao]: https://docs.morpho.org/learn/governance/organization/
[circle]: https://developers.circle.com/stablecoins/usdc-contract-addresses

Ethereum USDC is the data subject. The payment asset is [Base USDC][circle]
at `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`; the Testril payment
receiver and settlement contracts come from the USDC Depeg Replay release.

## Queries and modelled costs

Four binds, four materialization requests (coverage check or preparation), and
four reads. The client polls only when a job is pending. The end of each range
is exclusive and rolls at 00:00 UTC. Reserve state samples 168 hourly closes
for seven assets. Lifetime totals read one day and depend on Testril carrying
forward each reserve’s last cumulative row. Morpho holdings use seven daily
closes. Vault holdings count idle balances in MetaMorpho v1 vaults.

The indicative model uses 7,200 Ethereum blocks/day at the review's
2026-12-11 00:00 UTC cutoff (roughly 1,442 days from deployment). The block
numbers below are model estimates, anchored at provider creation. Using
[demo-strategy.md §8](https://github.com/ormi-labs/testril-demos/blob/main/docs/demo-strategy.md#8-costs-and-earnings),
each uncovered block costs $0.00012 to prepare and each cached read costs
$0.00002 plus $0.000001 per requested block. Bind and job status requests are
modelled as free.

| Function                     | Requested range, approximate Ethereum blocks       |         Blocks | Cold preparation |      Warm read |
| ---------------------------- | -------------------------------------------------- | -------------: | ---------------: | -------------: |
| `aave_v3.reserve_list`       | 16,291,071–26,676,270, provider creation to cutoff |     10,385,199 |        $1,246.22 |     $10.385219 |
| `aave_v3.reserve_state`      | 26,625,870–26,676,270, seven days                  |         50,400 |            $6.05 |      $0.050420 |
| `aave_v3.reserve_totals`     | 26,669,070–26,676,270, one day                     |          7,200 |            $0.86 |      $0.007220 |
| `morpho_blue.token_holdings` | 26,625,870–26,676,270, seven days                  |         50,400 |            $6.05 |      $0.050420 |
| **Total**                    |                                                    | **10,493,199** |    **$1,259.18** | **$10.493279** |

Cold preparation plus reads is about **$1,269.68** in the full-range model.
If the snapshot Functions bill only sampled blocks, direct cold preparation
would instead be $0.02016 for state (168 samples) and $0.00084 for holdings
(seven samples). Internal pool, market and vault discovery, and historical
backfill for lifetime accumulators, could affect the actual bill. Pricing and
cache length are pending production finalization. No live prices were measured.

A new UTC day adds around 7,200 blocks to the reserve-list read and shifts the
other windows. With prior coverage retained, four new tails cost up to about
$3.46 under the full-range model ($1.73 for the two event Functions plus about
$0.003 for the two snapshot Functions if billed by sample). The warm read then
rises by about $0.0072. Expired coverage can require much more. The cap gives
about $0.51 of room over the modelled warm read. A quote that would take the
accumulated charge above 11 USDC is refused before signing it. The calls are
sequential, so an earlier in-budget request may already have settled when a
later quote is refused.

## Failures

`src/errors.mjs` exports `describeFailure(error)` with a stable `{ code, details }`
for demo-owned failures. Other errors return `undefined`.

| Code                        | Meaning                                                      | Safe details                                                                                                                             |
| --------------------------- | ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `LIMIT_EXCEEDED`            | Offer or payment exceeds a fixed or cumulative limit         | `{}`                                                                                                                                     |
| `INVALID_PAYMENT_TERMS`     | Unsupported quote or signed payment                          | `{field}`, one of scheme, operation, network, asset, payTo, channel, amount                                                              |
| `WALLET_CANCELLED`          | Wallet request declined                                      | `{}`                                                                                                                                     |
| `WALLET_UNAVAILABLE`        | Browser wallet access failed                                 | `{}`                                                                                                                                     |
| `STATE_UNAVAILABLE`         | Payment status could not be read or saved                    | `{}`                                                                                                                                     |
| `INVALID_REQUEST`           | Unsupported relay request                                    | `{}`                                                                                                                                     |
| `TESTRIL_BINDING_REJECTED`  | Testril refused a bind                                       | `{functionSlug, reason}` with invalid_params, function_not_found, unsupported_chain or unknown                                           |
| `PROVIDER_REFUSED`          | Testril refused a Function operation                         | `{provider, operation, kind}` with provider testril and kind invalid_params, state, materialize_holes_taken, payment_required or unknown |
| `PROVIDER_UNAVAILABLE`      | Request failed or the indexing job stopped                   | `{provider, operation}`                                                                                                                  |
| `PROVIDER_INVALID_RESPONSE` | Read was paginated                                           | `{provider, operation}`                                                                                                                  |
| `PAYMENT_UNCERTAIN`         | A forwarded payment lacks a matching settlement confirmation | `{provider, operation}`                                                                                                                  |

## Offline checks

```sh
npm run lint
npm run format:check
npm run build
npm test
npx playwright install chromium
npm run test:browser
```

The original 13 predicates and their tests remain in place. The page groups
the results into four cross-check statements. The browser suite uses its own
local fake Testril peer and wallet on desktop and at 390 × 844.
