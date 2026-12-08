# ENS name biography

The life of two famous ENS names on Ethereum since the registry was deployed:
every owner, resolver and address change, and every registration and renewal
with its cost in ETH. The page proves its numbers: no renewal may expire
earlier than the one before (one may add no time, as vitalik.eth's renewal at
block 15305008 did), costs must be integer wei, a wrapped name's expiry
must equal the registrar expiry plus the 90-day grace period, registry rows
must be in block order, and the address record must cover every month.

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

Working directory: `demos/ens-name-biography`

```sh
npm ci
npm start
```

Open http://127.0.0.1:4180, press **Connect wallet**, choose a deposit and
press **Fetch from Testril**. The fetch runs in the page:

1. The page keeps a run key in `localStorage` for your wallet address. Your
   wallet signs one USDC deposit into the x402 escrow channel whose
   `payerAuthorizer` is that run key; the run key signs every voucher. A fetch
   asks your wallet once. What is left stays in the channel for
   the next fetch.
2. For each bind the page calls `bind`, asks `materialize` for the whole window
   (Testril charges only for blocks it has not indexed), follows the job, then
   `read`s the window. Calls go through the server's `/mcp` relay, since
   Testril answers no cross-origin requests.
3. The page shows a bar per bind and overall from Testril's job progress
   (`blocks_done` of `blocks_total`) and what was paid. Then it draws four
   headline numbers, a timeline with one lane per name, a table of every
   change in order, and the cross-checks. **Download this run**
   saves the run as JSON.

The window follows the moment you press the button, so each new UTC day adds
one day to index. A deposit smaller than a call's price is raised to that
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
npm run test:browser
npm run lint
npm run format:check
```

`npm test` checks the cross-check passes on the fixture and fails when renewals
expire out of order, when a cost is in ETH instead of wei, when a wrapped
expiry lacks the grace period or the registrar expiry is in milliseconds, when
registry rows are out of block order, or when a month is missing or duplicated;
that a fetch asks the wallet for one deposit and pays every call with the run
key; that a refused `materialize` is asked again; that a read naming a next page
stops the fetch; and that a press through the relay ends in the shaped report.
`npm run test:browser` (after `npx playwright install chromium`) connects a fake
wallet, presses the button against the fake Testril on desktop and mobile, and
counts one wallet signature. The fixture lives in `test/`.

## Subjects and window

Registry history starts at the registry deployment (2020-01-30T00:37:12Z);
earlier history lives in the pre-2020 registry and is not covered.
Every window ends at 00:00 UTC on the day of the press (the address record at
the start of that month), so it follows the press. The end is not included.

| Subject                       | Address                                      | Note   |
| ----------------------------- | -------------------------------------------- | ------ |
| ENS registry                  | `0x00000000000c2e074ec69a0dfb2997ba6c7d2e1e` |        |
| BaseRegistrar                 | `0x57f1887a8bf19b14fc0df6fd9b2acc9af147ea85` |        |
| ETHRegistrarController (2020) | `0x283af0b28c62c092c9727f1ee09c02ca627eb7f5` | verify |
| ETHRegistrarController (2023) | `0x253553366da8546fc250f225fe3d25d0c782303b` | verify |
| ETHRegistrarController (2025) | `0x59e16fccd424cc24e280be16e11bcd56fb0ce547` | verify |
| NameWrapper                   | `0xd4416b13d2b3a9abae7acd5d6c2bbdbe25686401` |        |

Names: `vitalik.eth` and `nick.eth`. The registry and registrar start instant
and the NameWrapper start instant (2023-03-28T12:13:11Z, its creation block, so
the wrapped window means "since the wrapper existed") are also to verify before
fetching. `cost` counts only the listed controllers.

Both names were registered before the window starts, and the registrar rows
carry no event kind. The first registrar row in the window is therefore labelled
"First in window" and is not counted as a renewal: with real data it is most
likely a renewal. Renewals, renewal cost and owner changes count only what
follows the first row.

## Binds (`src/report.mjs`)

| Name                                        | Function             | Chain | Params                                   | Window               |
| ------------------------------------------- | -------------------- | ----- | ---------------------------------------- | -------------------- |
| `vitalik-domain`, `nick-domain`             | `ens.domain`         | 1     | `registry`, `name`                       | 2020-01-30 → today   |
| `vitalik-registration`, `nick-registration` | `ens.registration`   | 1     | `base_registrar`, `label`, `controllers` | 2020-01-30 → today   |
| `vitalik-address`, `nick-address`           | `ens.address_record` | 1     | `registry`, `name`, `by` (`month`)       | 2020-01 → this month |
| `vitalik-wrapped`, `nick-wrapped`           | `ens.wrapped_domain` | 1     | `name_wrapper`, `name`                   | 2023-03-28 → today   |

The registry, registrar and wrapper binds are read in 30-day chunks. Their rows
carry a block, address-record rows a month. The timeline places both on one time
axis: a month at its first instant, a block by linear interpolation inside the
read whose resolved block range holds it. The positions are approximate within
a 30-day read; the order of the registry, registrar and wrapper events is
exact. `check` fails on a row whose block lies outside every read of its bind.
