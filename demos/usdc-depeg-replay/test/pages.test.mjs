import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createApp } from "../src/server.mjs";

const built = existsSync(new URL("../public/build/app.js", import.meta.url));

test("the page is served with its styles and CSP, and no secrets", async (t) => {
  const server = createApp();
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}`;

  const page = await fetch(url);
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-type"), /^text\/html\b/);
  assert.match(
    page.headers.get("content-security-policy"),
    /script-src 'self'/,
  );
  const html = await page.text();
  assert.match(html, /<title>USDC Depeg Replay · Testril demos<\/title>/);
  assert.match(html, /<h1 id="demo-title">USDC Depeg Replay<\/h1>/);
  assert.match(html, /src="build\/app\.js"/);

  assert.match(html, /<h2 id="question-title">What happened to USDC/);
  assert.match(
    html,
    /<section class="costs"[\s\S]*?<h2 id="costs-title">Costs/,
  );
  assert.match(html, /<details id="background">\s*<summary>Background</);
  assert.match(html, /<details id="burner-details" hidden>/);
  assert.match(html, /biggest burning addresses are\s+Circle's own addresses/);
  assert.match(
    html,
    /<p id="chart-note" class="chart-note">\s*Top line: hourly/,
  );
  assert.match(
    html,
    /Before paying, the agent gets an itemized quote with the exact USDC\s+amount, and it pays only that\./,
  );
  assert.doesNotMatch(html, /\$X\.XX|recorded-cost/);
  assert.match(html, /Runs with your wallet have a \$0\.25 spending cap\./);
  assert.match(
    html,
    /<th scope="col">Approach<\/th>\s*<th scope="col">Fees<\/th>\s*<th scope="col">Effort<\/th>\s*<th scope="col">Catch<\/th>/,
  );
  assert.match(html, /<tbody id="cost-rows"><\/tbody>/);
  assert.match(
    html,
    /<details id="cost-sources">\s*<summary>Sources &amp; Assumptions</,
  );
  assert.match(html, /\$0\.25 spending cap/);
  assert.doesNotMatch(html, /Spending limits|fixture/i);

  assert.match(html, /role="tablist" aria-label="Run mode"/);
  assert.match(
    html,
    /id="recorded"[\s\S]*?role="tab"[\s\S]*?aria-selected="true"/,
  );
  assert.match(
    html,
    /id="run-panel" role="tabpanel" aria-labelledby="recorded"/,
  );
  assert.match(html, /id="live-controls" hidden/);

  const css = await fetch(`${url}/style.css`);
  assert.equal(css.status, 200);
  assert.match(css.headers.get("content-type"), /^text\/css\b/);
  assert.equal((await fetch(`${url}/.env`)).status, 404);
  assert.equal((await fetch(`${url}/package.json`)).status, 404);

  if (built) {
    const bundle = await fetch(`${url}/build/app.js`);
    assert.equal(bundle.status, 200);
    assert.ok((await bundle.text()).length > 0);
  }
});

test("the recording uses `dependency` and has no recorded cost until a real run drops in", async () => {
  const recording = JSON.parse(
    await readFile(
      new URL("../recordings/historical-run.json", import.meta.url),
      "utf8",
    ),
  );
  const { params } = recording.scope.find(
    (bind) => bind.function_slug === "erc20.wallet_counterparties",
  );
  assert.ok(params.dependency);
  assert.equal("swap" in params, false);
  // A fixture has no cost yet; a real recording carries the amount it paid.
  assert.equal(
    "spentAtoms" in recording,
    recording.metadata.kind !== "fixture",
  );
});

test("Ormi costs name no Gateway plan", async () => {
  const { costs, sources } = await import("../public/costs.js");
  const ormi = costs.find(([approach]) => approach === "Ormi Subgraphs");
  assert.equal(ormi[1], "$25-75/mo per subgraph");
  const source = sources.find(
    ([, url]) => url === "https://ormilabs.com/pricing",
  );
  assert.equal(
    source[0],
    "Ormi pricing: $25 on The Graph Network, $75 Production, per subgraph/month",
  );
  for (const file of [
    "../public/costs.js",
    "../public/index.html",
    "../README.md",
  ]) {
    const text = await readFile(new URL(file, import.meta.url), "utf8");
    assert.doesNotMatch(text, /gateway/i);
  }
});
