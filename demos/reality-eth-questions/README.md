# Reality.eth questions

Questions asked on Reality.eth v3 on Ethereum and Gnosis over the last 30 days,
and the answers given to them. Each new answer must stake at least double the
bond of the one before, so a disputed question climbs a ladder of bonds. The
page shows the most disputed question's ladder and a table of the 20 questions
with the most answers. It proves its numbers: every bond must be at least
double the previous bond on the same question. An arbitrator's ruling carries
no bond (`realitio.answer` serves it with `is_ruling` true and bond 0) and is
left out of that rule. Answers to questions asked before the window are counted
but not listed: on Gnosis, where Omen markets resolve weeks after they open,
33 of 73 answers in the 30 days to 2026-11-17 were for older questions.

Every number on the page comes live from Testril when you press **Fetch from
Testril**, paid from your own wallet. The first fetch has Testril index the
data; later fetches only read what Testril already indexed. A real fetch can fail the cross-check, and the
page then shows the failure instead of the passed checks, when:

- an answer does not beat the previous bond, because `realitio.answer` keeps a
  row for a bond that does not beat the question's bond;
- an answer was revealed from a commitment: its row sits at the reveal block,
  not where it was committed, so block order can misplace it.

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

Working directory: `demos/reality-eth-questions`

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
   headline numbers, the bond ladder of the most disputed question, a table of 20
   questions, and the cross-checks. **Download this run**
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

`npm test` checks the cross-check passes on the fixture (also when answers
arrive out of order, for a bond of exactly double, for an answer to a question
asked before the window and for an arbitrator's bond-0 ruling) and fails on a
bond raised by only 1.5 times; that a fetch asks the wallet for one deposit and
pays every call with the run key; that a refused `materialize` is asked again;
that a read naming a next page stops the fetch; and that a press through the
relay ends in the shaped report. `npm run test:browser` (after `npx playwright
install chromium`) connects a fake wallet, presses the button against the fake
Testril on desktop and mobile, and counts one wallet signature. The fixture
lives in `test/`.

## Subjects and window

| Subject                 | Chain        | Address                                      | Note   |
| ----------------------- | ------------ | -------------------------------------------- | ------ |
| Reality.eth v3 (native) | Ethereum (1) | `0x5b7dd1e86623548af054a4985f7fc8ccbb554e2c` | verify |
| Reality.eth v3 (native) | Gnosis (100) | `0xe78996a233895be74a66f451f1019ca9734205cc` | verify |

Both addresses hold contract code on their chain's public RPC; confirm they are
the v3 native-token deployments before fetching. Bonds are in raw wei: ETH on
Ethereum and xDAI on Gnosis, both 18 decimals.

The window is the 30 UTC days before the day of the press (`from_time` 30 days
before today 00:00 UTC, `to_time` today 00:00 UTC), the same for both chains.

Production (`https://api.testril.si/mcp`) serves Gnosis (chain 100) and binds
`realitio.question` there.

## Binds (`src/report.mjs`)

| Name                 | Function                     | Chain | Params     | Window          |
| -------------------- | ---------------------------- | ----- | ---------- | --------------- |
| `ethereum-questions` | `realitio.question`          | 1     | `realitio` | 30 days → today |
| `ethereum-answers`   | `realitio.answer`            | 1     | `realitio` | 30 days → today |
| `ethereum-outcomes`  | `realitio.question_outcomes` | 1     | `realitio` | 30 days → today |
| `gnosis-questions`   | `realitio.question`          | 100   | `realitio` | 30 days → today |
| `gnosis-answers`     | `realitio.answer`            | 100   | `realitio` | 30 days → today |
| `gnosis-outcomes`    | `realitio.question_outcomes` | 100   | `realitio` | 30 days → today |
