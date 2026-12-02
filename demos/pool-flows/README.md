# Pool Flows: Testril and Nansen

Hosted at `https://demos.testril.si/pool-flows/`.

Compare the cost and time of retrieving USDC transfers into and out of Uniswap’s USDC/WETH liquidity pool on Ethereum. Choose **All transfers** to compare every transfer and exact amount, including repeated transfers, or **Daily totals** to compare the complete daily summary for each counterparty. Both methods show read price and time.

Both **Historical Run** and **Run with your Wallet** show agreement and compare **Cost** (USDC) and **Time** (seconds) with bars for completed reads. Use the selector in **Run details** to switch the ledger, JSON download and **Full costs & times** breakdown. The breakdown covers preparation, reading and provenance and links to **Why it matters**.

## Run

Requires Node.js 22.13+ and npm on macOS or Linux:

```bash
cd demos/pool-flows
npm ci
npm start
```

Open `http://127.0.0.1:4178`. Stop with Ctrl+C. After extracting the source ZIP, run from the extracted `pool-flows` directory, omitting the first `cd`. Paul starts and stops interactive programs himself.

Optional configuration: copy `.env.example` to `.env`. Defaults use production `https://api.testril.si/mcp`, `https://api.nansen.ai` and the public Ethereum node `https://rpc.mevblocker.io`. `TESTRIL_MCP_URL`, `NANSEN_URL` and `ETHEREUM_RPC_URL` override them. No provider account, API key or server signing key is required. Browser wallets must support injected Ethereum providers and typed-data signing; WalletConnect and contract-wallet signatures are not implemented.

## Historical and wallet runs

**Historical Run** plays the full UTC day of 10 November 2026: **7,139 matching transfers**, including all 69 Nansen transaction-history pages. It was recorded on 17 November using the same local browser client against both production APIs, with automated wallet approval. Read service charges were 0.007193 USDC for Testril and 0.690000 for Nansen; read times were 3.918 and 160.629 seconds respectively, including approval and signing. These measure provider retrieval from that client, not Cloudflare gateway latency or a repeated latency study. The saved ledger sample makes no provider requests or payments. The daily-summary benchmark is a separate recording; the ledger’s timings are never presented as an aggregate query. Both original hourly recordings remain in the source archive.

**Dune (MPP)** and **Allium** are extra columns on the same comparison. Both currently show **N/A**. Dune has no x402 product; account-free access is Tempo MPP, but its payment endpoint returns an internal error when a session is opened (reproduced with stock mppx on a trivial query, with no on-chain spend). The reason under the Dune cost figure is “Dune's payment endpoint returns an internal error”. The MPP client remains in this tree but is switched off, so the demo does not open a paid Dune session. Allium’s advertised x402 host no longer returns a payment challenge, so its reason is “x402 not working”. The Testril and Nansen comparison is unchanged.

The **Daily totals** run was recorded on 19 November for the same full UTC day: both providers returned 787 USDC counterparties covering 7,139 transfers. Every counterparty’s count and exact incoming/outgoing token amounts matched, including comparison against each provider’s saved full-day ledger. Read costs were 0.007193 USDC for Testril and 0.050000 for Nansen; read times were 7.926 and 4.047 seconds, including approval and signing. Testril was cheaper; Nansen was faster in this run. Testril preparation cost another 0.860760 USDC and took 13.621 seconds including setup and signing; provenance took 3.754 seconds with no charge requested. Total service charges were 0.917953 USDC, with no new deposit. These are single-run observations, recorded separately from the transaction benchmark. The saved JSON contains both complete summaries, payment confirmations, phase timings, aggregate provenance, transfer-source block provenance and the verification record. The verification reuses the previously checked full-day ledgers; it made no new independent Ethereum retrieval.

**Run with your Wallet** lets visitors select a completed UTC day. The initial selection is yesterday. The report address remains Ethereum pool `0x88e6a0c2ddd26feeb64f039a2c41296fcb3f5640`; the token remains Ethereum USDC. The connected wallet pays for data in Base mainnet USDC and does not change the pool address.

Before any purchase, the server resolves both UTC boundaries against finalized Ethereum blocks. It checks the node’s chain ID and the blocks immediately before each boundary. Date strings must identify real completed days from 31 July 2015 onward; not-yet-finalized days cannot run. Visitors cannot supply block numbers, another address or a node URL. The resolved scope is saved with the run and returned to the browser. Changing the date clears displayed results; a pending purchase prevents changing it.

Testril uses `[00:00:00, next day 00:00:00)`. Nansen [documents inclusive date bounds](https://docs.nansen.ai/guides/data-methodology-and-technical-reference), so its request ends at `23:59:59` on the selected date, matching Ethereum’s whole-second timestamps. All transfers uses Nansen’s **transaction history**. Daily totals uses its **counterparty summary**, with token interactions, wallet grouping and every page of up to 1,000 counterparties. Only USDC statistics are compared; counts for other tokens and USD valuations are excluded. Both historical hourly transaction listings matched Testril.

Each live run binds Testril’s selected Function, checks coverage, purchases any missing preparation, reads the result and retrieves provenance. All transfers uses `erc20.wallet_transfers`; Daily totals uses `erc20.wallet_counterparties` with `{swap: {wallet, tokens: [token]}, by: "day"}`. It then retrieves every corresponding Nansen page. Each purchase requires wallet approval. Provider calls are sequential to avoid overlapping prompts. Unknown settlement stops the run and is never automatically submitted again.

When two visitors prepare the same day, Testril may answer a signed **prepare** payment with a fresh `payment_required` quote and no receipt because the other visitor took part of the day first. Nothing settled, so the run releases that payment’s allowance, looks at the day again and waits for the other visitor’s preparation job, reads straight away if the day is already prepared, or asks for approval of the new quote. After three refusals it stops without charge. A job that starts between the coverage check and the read is waited for in the same way. Any other error after a signature, and any `payment_required` answer to a read or provenance payment, remains uncertain and stops the run. **Discard this attempt** appears next to an unresolved purchase: after a confirmation that tells the visitor to check their wallet, it clears the pending entry from the browser journal, keeps the attempt as evidence and allows a new run.

## What daily totals compare

The new Function was introduced by [Testril PR 386](https://github.com/ormi-labs/testril/pull/386). Both sides return counts for each counterparty; the headline sums those counts, not the number of counterparties. When Nansen supplies exact per-token `token_in_amount` and `token_out_amount`, the demo also compares every incoming and outgoing amount in raw USDC units. Missing amounts remain unavailable, and the agreement message explicitly limits the comparison to counts. USD values are never substituted for token amounts. Malformed or inexact token amounts fail validation rather than being rounded.

Testril counts each Transfer event once, including zero-value events. A self-transfer counts once and contributes to neither incoming nor outgoing amounts. Mint/burn counterparties use the zero address. The interface reports differences rather than adjusting either provider’s figures to force agreement. Amounts and counts retain integer precision. Repeated counterparties across Nansen pages stop the run instead of inflating the answer.

Daily totals does **not** buy or download the underlying transfer ledger. Its provenance identifies the source `erc20.wallet_transfers` binding and range. The run also retrieves that source’s provenance, retaining both links in the export and charging both requests to the provenance phase. An aggregate citation is not misrepresented as a list of source blocks.

PR 386 changes transfer rows from `from`/`to` to `counterparty`/`direction` and increments the source Function’s version. New live runs always bind again. The gateway reconstructs endpoints from the new directions; archived recordings and the preceding deployed release’s endpoint format also normalize to the same ledger. Provenance preserves the actual source version (1 or 2). A release may require preparing the new source version again; old preparation costs are not copied onto it.

## Costs, timing and limits

Summary metrics compare **reading only**. Query time includes quote negotiation, approval and signing, and complete retrieval, excluding preparation and provenance. Full costs & times shows the three phases separately. When data was reused, the preparation row shows its earlier cost/time when known, or Unknown; a note states that no new preparation charge was made and gives current setup/coverage-check time. For fresh preparation, the row includes binding, coverage checks and materialization wait. Nansen’s internal preparation is unknown.

The full-day sample reused prepared Testril data. Its known earlier preparation charges total **0.860760 USDC**, displayed separately; the complete preparation time was not recorded. The new read required a 0.010000 USDC escrow deposit, not an additional service fee.

The historical recording used automated wallet approvals. Its approval timing does not represent a person’s interaction. The independent day lookup is common to both providers, measured separately, and requests no payment. Total elapsed time and payment counts remain available under payment evidence. Provider receipts assert confirmations; a deposit transaction is not a second service fee or proof that every voucher has already been claimed on-chain.

`src/dune-mpp.mjs` is the later Dune runner. Dune’s unpaid challenge is a Tempo contract-escrow session and does not advertise `sessionProtocol: v2`, so the client is the legacy session manager in pinned `mppx@0.12.0`. The escrow is pinned to `0x33b901018174DDabE4841042ab76ba85D4e24f25`, the token to Tempo USDC.e, the recipient to Dune’s challenged payee, and the chain to Tempo mainnet **4217**. A caller cannot raise the **15 USD** ceiling or point the session at another scope. The ceiling includes the deposit and the stablecoin network fee. The client journals the channel and the funding intent before it returns a signature, reads the escrow after funding and after close, and derives the deposit and refund from those confirmed amounts. A conflicting receipt is rejected. If cooperative close does not finalize the channel, the error keeps the channel id for `escrow.withdraw`. Result pages must carry the same execution id, the completed state, a consistent total, and a contiguous offset. Each request asks only for the remaining row budget. Result links are rebuilt on `https://api.dune.com`; a `next_uri` is not followed. Read time starts before the session is created, so it includes payment signing. A call spends nothing unless the caller passes `paid: true` and an account. The unpaid probe strips payment headers and cannot be given a session. Tests replay a captured unpaid challenge through a mock Tempo node that refuses broadcasts. They never open a funded channel. `src/dune-reconcile.mjs` checks that the saved Testril and Nansen ledgers are the same 7,139 USDC transfers for this pool on 10 Nov 2026, and certifies a Dune ledger only when those baselines agree and the Dune rows have the same pool, token, and blocks.

A later paid trial is **switched off** until Dune’s session-open endpoint stops returning HTTP 500. The runner `src/dune-trial.mjs` refuses to spend while `duneMppLive` is false. When that flag is turned back on, it still needs Paul’s approval before any spend. Fund `0x119Bc9077C0579daAfBe6750756226be9B6e0343` with about **20 USDC.e** (or OUSD) on Tempo mainnet, chain ID **4217**. The client’s ceiling stays **15 USD** including fees; it is not a request option. Tempo prices gas in attodollars, and the client converts that quote into 6-decimal TIP-20 atoms before applying the ceiling. Dune’s listed execution price is about **4 USD**; execute, status, and results together are expected around **4–12 USD**, plus a small stablecoin network fee. The defaults refuse the network. An authorized run broadcasts a signed raw transaction only through the explicit Tempo RPC passed by the caller. `eth_sendTransaction` stays refused.

From this directory, with the key only in the gitignored `.env`:

```bash
node --env-file=.env src/dune-trial.mjs
```

`.env` must set `DUNE_MPP_PAYER_PRIVATE_KEY`, `DUNE_MPP_PAYER_ADDRESS`, and `DUNE_MPP_RPC_URL` (`https://rpc.tempo.xyz` for Tempo mainnet). The script passes that RPC and Node’s `fetch` as the HTTP transport. Do not put the key on the command line or in git. This repository’s tests do not run that command.

Runs are limited to **2 USDC in service charges**, **1 USDC in new escrow deposits**, 100 Nansen pages (100 transaction records or 1,000 counterparty entries per page), 20,000 normalized rows and one hour. Charges and deposits are checked separately by both browser and gateway. These are per-run limits, not lifetime wallet limits. A limit stops the run without presenting a truncated report as complete. Existing compatible channels are reused. Unspent escrow stays in the channel until withdrawn; this demo has no withdrawal controls. Network fees are additional.

The gateway has no spending keys. Signatures are forwarded only for the approved operation and never persisted or exported. Both browser and gateway durably record intent before a signature is forwarded. The gateway also reserves the run allowance. Known confirmations survive later response failures. Interrupted or unreadable state cannot establish that nothing was spent.

## Provenance and source download

The interface shows provenance’s cost/time and links to [Why Provenance Matters](https://testril.si/blog/why-provenance-matters/). The interactive verification walkthrough has been removed. Testril’s provenance remains in live run exports; the source includes the independent checker and archived Ethereum evidence used to verify the historical recordings.

**Download source (ZIP)**, at the lower right, contains the independently runnable app, this README, lockfile, tests, saved recordings and verification materials. Local environment files, dependencies and runtime journals are excluded. The saved checker can be run from the source directory:

```bash
ETHEREUM_RPC_URL=https://rpc.mevblocker.io \
  node verification/verify.mjs verification/input.json result.json
```

This command checks the **two original hourly inputs**, not the full-day sample or an automatically selected live day. It only reads Ethereum and contains no signing key or payment code. Use a new output filename and your own node to choose your source of trust. The checker verifies source digests, finalized block references, time boundaries, exact amounts and all relevant Transfer events, including uncited blocks. It trusts the node’s canonical headers and complete logs rather than validating Ethereum consensus. Public inputs and instructions are also available in the [blog’s verification repository](https://github.com/ormi-labs/why-provenance-matters).

The daily recording’s `verification` object links the independently retrieved full-day Ethereum archive and records its SHA-256 digest. Every Testril transfer’s position and exact amount, every cited block hash and the provenance digest were checked against that evidence. Nansen’s complete normalized ledger matches Testril with multiplicity preserved. These checks trust the archived node data; they do not validate Ethereum consensus. The original hourly checker command above does not replay this separate daily verification.

## Exports and interrupted runs

**Download this run** contains the selected scope, retrieval method, complete normalized provider rows, timing, public payment receipts and provenance. Partial runs export as attempts. Signatures, private keys and temporary challenges are excluded.

The local gateway stores metadata in ignored `runtime/` files using atomic replacement. Use one server process for that directory. Each run’s operations are serialized. Repeated paid request IDs are refused. Do not delete journals to retry purchases.

Each live method has its own Run button and spending limits. Running one does not purchase the other. Missing historical measurements are labelled “Not recorded”.

The browser keeps the latest live run for each method in IndexedDB, displaying results for the selected day. The previous single-run local-storage journal is migrated automatically; unresolved purchases remain protected across both methods. **Check saved payment status** can recover a known confirmation without another purchase; it does not repeat the data request. An uncertain outcome keeps new runs disabled. Retain the attempt and inspect wallet/provider evidence. A fresh purchase after a known confirmation is an explicit new run, not automatic recovery. This demo does not implement unattended settlement reconciliation.

## Checks

From this directory:

```bash
npm test
npm run lint
npm run format:check
npx playwright install chromium
npm run test:browser
REPORT_DATE=2026-11-10 npm run preflight # Unpaid ledger discovery
REPORT_DATE=2026-11-10 COMPARISON_METHOD=totals npm run preflight # Unpaid summary discovery
```

Tests use HTTP/MCP/RPC peers and a public unfunded test identity, with no real spending. They check different selected days and block ranges, inclusive/exclusive boundaries, invalid dates, unavailable/wrong-network nodes, pagination, exact amounts, limits, cancellation, duplicate requests, protected pending state and exports. A 62-page run verifies the actual HTTP adapters. Browser checks cover both layouts, all ledger rows, tab/date isolation and actual payment dialogs. Test-owned servers stop afterward. Screenshots are written to `docs/screenshots/` when that repository directory exists.

Preflight defaults to yesterday, checks Ethereum boundaries and obtains unsigned provider offers. It does not sign, pay, create a materialization job or submit a transfer. It does not prove paid delivery.

For manual verification, compare both summary metrics, inspect all 7,139 historical transfers in each provider’s ledger, and check the phase table. On the wallet tab, select another day and confirm that historical figures disappear. A funded live run requires explicit spending authorization; approve each quote and inspect the dated export. Reload with a pending attempt to confirm that date changes and new runs remain blocked.

The opt-in `test/live-smoke.mjs` is an operator tool, excluded from normal tests. It requires `ALLOW_PAID_SMOKE=1` and a locally supplied `TESTRIL_PAYER_PRIVATE_KEY`, and signs in the Node process. By default it stops at 0.10 USDC in service quotes, 0.01 in new deposits or 0.11 combined. `PAID_SMOKE_METHOD=totals` selects the new summary comparison (default `transactions`); `PAID_SMOKE_DATE` selects a completed UTC day; `PAID_SMOKE_URL=https://demos.testril.si/pool-flows/` targets production instead of its temporary local server. `PAID_SMOKE_EXPECTED_PAYER` checks the signing address. The three allowance variables `PAID_SMOKE_SERVICE_CAP_ATOMS`, `PAID_SMOKE_DEPOSIT_CAP_ATOMS` and `PAID_SMOKE_COMBINED_CAP_ATOMS` must only be raised with explicit funding authorization; they cannot exceed the demo caps. `PAID_SMOKE_BASE_RPC_URL` optionally selects the Base node. The script saves reserved quotes before approval, retains a safe attempt on failure, closes its temporary server and must not be automatically repeated. Local operator runs also save `provider-http.jsonl` with page, paid/unpaid, HTTP status and quote/receipt-presence flags. It contains no headers, signatures or response bodies; diagnostic write failures cannot discard a provider response. Never fund the deterministic test identity.

`test/total-smoke.mjs` is a separate operator experiment comparing a full-day **total** using Nansen counterparties against a Testril transfer read counted locally. It does not change the browser comparison. It requires the same explicit opt-in and locally supplied key, an exact `PAID_SMOKE_EXPECTED_PAYER`, and `PAID_TOTAL_PRIOR_JOURNAL` naming the earlier full-day gateway status JSON so its reservations remain in the overall budget. It fixes the date to 10 November 2026, permits at most another 0.10 USDC including deposits, and never purchases materialization. Run with `node test/total-smoke.mjs` only after supplying those variables and authorizing the spend. Its temporary directory retains safe receipts, normalized counts and Testril rows; unknown outcomes stop without replay. Quote and paid-response times exclude signing. The summary parser excludes other tokens and rejects malformed or duplicate statistics; a non-final first page stops this one-page experiment rather than publishing a partial total.

## Failure and hosting contract

`src/errors.mjs` exports `describeFailure(error)`. Only this module’s branded failures are recognized; forged objects and hostile getters remain unknown. Wording is not an integration API. Descriptors contain exactly `{code, details}`.

| Code                        | Meaning                                                                                                                         | Details                  |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `INVALID_REQUEST`           | Invalid day or unsupported operation/parameters                                                                                 | `{}`                     |
| `SCOPE_UNAVAILABLE`         | Ethereum could not confirm the selected day’s finalized block range; no purchase submitted                                      | `{}`                     |
| `PROVIDER_UNAVAILABLE`      | Provider transport failed                                                                                                       | `{provider, operation}`  |
| `TESTRIL_BINDING_REJECTED`  | Explicit binding refusal                                                                                                        | `{functionSlug, reason}` |
| `PROVIDER_REFUSED`          | Provider explicitly refused an operation                                                                                        | `{provider, operation}`  |
| `PROVIDER_INVALID_RESPONSE` | Reply or payment offer cannot be safely consumed                                                                                | `{provider, operation}`  |
| `PAYMENT_UNCERTAIN`         | Submitted authorization lacks matching confirmation                                                                             | `{provider, operation}`  |
| `RUN_STOPPED`               | Expired, stopped, duplicate or unresolved run cannot proceed                                                                    | `{}`                     |
| `LIMIT_EXCEEDED`            | Service or deposit allowance would be exceeded                                                                                  | `{}`                     |
| `STATE_UNAVAILABLE`         | Durable state cannot be read or written safely                                                                                  | `{}`                     |
| `PAID_RUN_NOT_AUTHORIZED`   | A Dune MPP run was requested without an explicit spend authorization, or the unpaid probe was given a payment-capable transport | `{}`                     |
| `ACCOUNT_REQUIRED`          | A paid Dune session was requested without a Tempo payer account                                                                 | `{}`                     |

Dune payment failures may also include `channelId`, `deposit`, `spent`, `refund`, `fee`, `closure` (`finalized`, `open`, `unknown`, or `conflict`), and `withdrawal` (`escrow.withdraw` when the deposit is still escrowed). Amounts are strings of token atoms. No signature, transaction body, or key is included.

`functionSlug` is `erc20.wallet_transfers` or `erc20.wallet_counterparties`; binding `reason` is `invalid_params`, `function_not_found`, `unsupported_chain` or `unknown`. `provider` is `testril`, `nansen`, or `dune`. `operation` is `bind`, `inspect`, `coverage`, `job`, `read`, `materialize`, `provenance`, `transactions`, `counterparties`, `source-provenance`, `execute`, `status`, `results`, or `close`. Nansen uses `transactions` or `counterparties`. Dune uses `execute`, `status`, `results`, or `close`. No raw provider/node text, credentials, signatures, stack or arbitrary cause is safe context.

`createApi` in `src/api.mjs` is the Request/Response integration. New bodies contain `{payer, window, method}`, with `window` a `YYYY-MM-DD` date and `method` either `transactions` (default) or `totals`. The selected method is saved with the run and cannot change between purchases. The resolved scope is persisted in `run.report`; clients cannot supply it. Legacy `"day"` and numeric `12`/`13` identify retained historical windows for existing integrations. Older `{payer, hour}` journals remain readable for payment inspection but cannot execute another step. The hosting adapter supplies durable `load(id)`, `save(run)`, provider connections and its trusted error mapper. It serializes access, retains pre-submission intent and creates correlated public references. Hosted releases must verify the actual selected demo/adapter pair under the public demo/harness failure contract.

## Code map

`src/report-scope.mjs` resolves a day’s Ethereum boundaries. `src/gateway.mjs` validates operations and persists/reserves payments. `src/providers.mjs` owns MCP/HTTP and lossless normalization. `src/dune-mpp.mjs` is the unpaid-by-default Dune MPP client. `src/dune-reconcile.mjs` compares ledgers. `public/runner.js` orchestrates approvals and complete pagination for Testril and Nansen. `public/payments.js` signs Base USDC terms. `public/app.js` renders the three sections; `src/server.mjs` is the standalone host. `public/verification.js` is the historical checker used by the CLI and recording tests. No sibling demo or harness import is needed.
