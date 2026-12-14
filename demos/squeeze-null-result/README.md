# Morpho liquidity squeezes

Do MetaMorpho curators pulling USDC out of a Morpho Blue market warn of a
lock-up early enough to act on? In the five Stage 0b windows, the curator
signal failed the registered comparison with a plain utilisation alert.

## Run locally

Use Node.js 22.13+ and npm. From this directory:

```sh
npm ci
npm start
```

Open `http://127.0.0.1:4180`. Historical Run opens by default. Its download
contains the public-RPC study's counts, scope, metrics, and provenance. The
source ZIP contains the standalone app, build scripts, fixture and tests.

The wallet tab is disabled pending dynamic pricing. When enabled, it binds
Ethereum's `morpho_blue.market_state` and `morpho_blue.vault_reallocations`,
then requests unkeyed block pages. The browser carries market state forward
and buckets reallocations using the recorded UTC hour-to-block grid and
fixed set of study markets. Flow reads cover `(previous block, current
block]`. The shipped vault list is the unique vault column in the study's
retained log events. The demo checks the registered matched alert at 95%
utilisation. Live provider compatibility remains unverified. The relay ships closed with
the wallet action.

Before signing, the demo inspects both bindings for complete, unexpired index
coverage over all five windows. A missing range stops the run. If coverage
lapses during a read, the run stops without refilling it. Cold indexing is an
operator step outside the demo. An authorized operator materializes the two
bindings in advance over the five recorded windows and keeps their cache
coverage current. Visitor runs only pay for reads.

The replay measures a state hour as covered when all eligible markets have
observed balances and utilisation. Pre-creation hours come from the recording.
Successful full-range flow reads count as coverage even if they contain no
events. The wallet verdict excludes APR and oracle checks.

`PORT` and `TESTRIL_MCP_URL` override the local port and MCP endpoint. Each
wallet run uses Base USDC with separate 0.50 USDC limits for cumulative charges
and new deposits. Quotes are checked before signing. The browser saves payment
intent before forwarding and blocks another attempt if settlement is uncertain.
Check the original payment before discarding a saved attempt. There is no
automatic reconciliation.

## Checks

```sh
npm run lint
npm run format:check
npm run build
npm test
npx playwright install chromium
npm run test:browser
```

Open both tabs and confirm the historical chart and estimates are visible and
the wallet action is disabled. The suites use a local fake MCP peer.

Regenerate from the Stage 0b study's result directory with Python 3 and Node:

```sh
python3 scripts/record-stage0b.py /path/to/stage0b/results --verify
```

The optional verification replays study snapshots and flow events through the
same JavaScript used by the wallet run. It needs the study CSVs locally and
keeps the replay rows out of the recording.

## Failure catalog

`src/errors.mjs` exports `describeFailure(error)`. It returns a branded
`{ code, details }` descriptor for failures created by the demo. All context
values below are strings.

| Code                        | Exact detail fields                                                                                                                  | Meaning                                             |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------- |
| `INDEX_LAPSED`              | None                                                                                                                                 | The requested index coverage is missing or expired. |
| `INVALID_REQUEST`           | None                                                                                                                                 | Invalid relay envelope.                             |
| `LIMIT_EXCEEDED`            | None                                                                                                                                 | Quote, voucher, or deposit would exceed the cap.    |
| `INVALID_PAYMENT_TERMS`     | `field`: scheme, network, asset, payTo, channel, amount, operation                                                                   | Unsupported payment terms.                          |
| `WALLET_CANCELLED`          | None                                                                                                                                 | Visitor cancelled wallet approval.                  |
| `WALLET_UNAVAILABLE`        | None                                                                                                                                 | Wallet or expected account unavailable.             |
| `STATE_UNAVAILABLE`         | None                                                                                                                                 | Could not safely use the journal.                   |
| `TESTRIL_BINDING_REJECTED`  | `functionSlug`: one of the two Morpho function slugs above. `reason`: invalid_params, function_not_found, unsupported_chain, unknown | Testril refused binding.                            |
| `PROVIDER_REFUSED`          | `provider`: testril. `operation`: from the set below. `kind`: invalid_params, state, range_unavailable, payment_required, unknown    | Testril refused an operation.                       |
| `PROVIDER_UNAVAILABLE`      | `provider`: testril. `operation`: from the set below                                                                                 | Provider transport failed.                          |
| `PROVIDER_INVALID_RESPONSE` | `provider`: testril. `operation`: inspect or read                                                                                    | The MCP reply was incomplete.                       |
| `PAYMENT_UNCERTAIN`         | `provider`: testril. `operation`: read                                                                                               | Review the saved payment before retrying.           |

Provider operations are initialize, bind, inspect, and read.
