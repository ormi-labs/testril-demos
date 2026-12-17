# DeFi Hypothesis Check

Can withdrawals by MetaMorpho vault curators warn lenders about a Morpho
market freeze? This page compares the historical public-RPC backtest's result
with a simple utilization alarm, event by event. It shows estimated fees
for Testril and three alternative approaches.

## Run locally

Use Node.js 22.13+ and npm. From this directory:

```sh
npm ci
npm start
```

Open http://127.0.0.1:4180. Set `PORT` to use another local port. The page
serves static files and uses the historical recording for the chart and
study windows. The run download contains the original public-RPC study
counts, scope, metrics and provenance. The source ZIP contains the standalone
page, server, recording, and offline verification scripts and tests.

## Checks

```sh
npm run lint
npm run format:check
npm run build
npm test
npx playwright install chromium
npm run test:browser
```

The browser checks the chart, page copy and both downloads on desktop and
mobile. Set `HYPOTHESIS_ALT_COSTS` to the path to the project's `ALT-COSTS.md`
to verify the disclosure links, fees, and workload against the original notes. Set
`HYPOTHESIS_SCREENSHOTS` to an output directory to capture the page.

With the historical backtest CSVs available locally, regenerate and verify the
recording with Python 3 and Node:

```sh
python3 scripts/record-stage0b.py /path/to/stage0b/results --verify
```

This replays the study's state and flow samples against the recorded
counts and keeps the replay rows out of the downloadable JSON.
