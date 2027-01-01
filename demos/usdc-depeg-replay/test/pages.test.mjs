import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createApp } from "../src/server.mjs";
import { prerender } from "../src/prerender.mjs";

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
    /script-src 'self' https:\/\/static\.cloudflareinsights\.com;/,
  );
  assert.match(
    page.headers.get("content-security-policy"),
    /connect-src 'self' https:\/\/cloudflareinsights\.com;/,
  );
  const html = await page.text();
  assert.match(html, /<title>Market Event Replay · Testril demos<\/title>/);
  assert.match(
    html,
    /<h1 id="demo-title">Market Event Replay<\/h1>\s*<p id="demo-subtitle">The USDC depeg, March 2023<\/p>/,
  );
  assert.match(html, /src="build\/app\.js"/);

  assert.match(html, /<h2 id="question-title">What happened to USDC/);
  assert.match(
    html,
    /<section id="costs" class="costs"[\s\S]*?<h2 id="costs-title">Costs/,
  );
  assert.match(html, /<details id="background">\s*<summary>Background</);
  assert.match(html, /<details id="burner-details">/);
  assert.match(html, /biggest burning addresses are\s+Circle's own addresses/);
  assert.match(
    html,
    /<p id="chart-note" class="chart-note" hidden>\s*Top line: hourly/,
  );
  assert.match(
    html,
    /Before paying Testril, the agent gets an itemized quote with the\s+exact USDC amount, and it pays only that\./,
  );
  assert.doesNotMatch(html, /recorded-cost|recorded-amount/);
  assert.match(
    html,
    /<p id="chart-answer" class="chart-note">\s*The price bottomed at \$0\.8833 on 11 March \(UTC\)\. Burns surged\s+before the drop, slowed over the weekend, and surged again on 13\s+March once the price was near \$1\./,
  );
  assert.match(html, /An agent did this with Testril\. It took three queries/);
  assert.doesNotMatch(
    html,
    /\$X\.XX|\bquick\b|\bcheap\b|\best\.|\bsample|\bpending\b|finalized|modelled|\bup to\b/i,
  );
  assert.doesNotMatch(html, /Runs with your wallet/);
  assert.match(
    html,
    /<th scope="col">Approach<\/th>\s*<th scope="col">Fees<\/th>\s*<th scope="col">Effort<\/th>\s*<th scope="col">Catch<\/th>/,
  );
  assert.match(html, /<tbody id="cost-rows">\s*<!--static:costRows--><tr>/);
  assert.match(
    html,
    /<details id="cost-sources">\s*<summary>Sources &amp; Assumptions</,
  );
  assert.doesNotMatch(html, /spending cap/i);
  assert.match(html, /<span id="cost" hidden><\/span>/);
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

test("the recording is the real run with its exact cost and headline numbers", async () => {
  const recording = JSON.parse(
    await readFile(
      new URL("../recordings/historical-run.json", import.meta.url),
      "utf8",
    ),
  );
  assert.equal(recording.metadata.kind, "recorded");
  assert.equal(recording.state, "done");
  assert.equal(recording.spentAtoms, "12868");
  assert.equal(recording.report.checks.ok, true);
  const { lowest, burned, minted } = recording.report.view;
  assert.equal(lowest.price, "$0.8833");
  assert.equal(burned, "$6.20B");
  assert.equal(minted, "$1.67B");
  const { params } = recording.scope.find(
    (bind) => bind.function_slug === "erc20.wallet_counterparties",
  );
  assert.ok(params.dependency);
  assert.equal("swap" in params, false);
});

test("costs name the recorded amount and no estimate", async () => {
  const { costs, sources } = await import("../public/costs.js");
  const testril = costs.find(([approach]) => approach === "Testril");
  assert.doesNotMatch(testril[1], /est\./);
  const text = JSON.stringify([costs, sources]);
  assert.match(text, /12799 \+ 69 = 12868 atoms = 0\.012868 USDC/);
  assert.doesNotMatch(text, /0\.0302|30200|est\./);
  assert.match(
    await readFile(new URL("../public/index.html", import.meta.url), "utf8"),
    /12799 atoms for its three\s+materialize calls and 69 atoms for its three reads, 12868 atoms in\s+total/,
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

test("the raw HTML carries the recorded run and is current", async () => {
  const read = (file) => readFile(new URL(file, import.meta.url), "utf8");
  const html = await read("../public/index.html");
  const recording = JSON.parse(await read("../recordings/historical-run.json"));
  assert.equal(prerender(html, recording), html, "run npm run build");
  assert.match(
    html,
    /and cost\s+<span id="method-amount"\s*><!--static:fees-->\$0\.013</,
  );
  assert.match(html, /<strong>\$0\.8833<\/strong><span>03-11 07:00<\/span>/);
  assert.match(html, /<strong>\$6\.20B<\/strong>/);
  assert.match(html, /<td>0x55fe…44b8<\/td><td>99\.7%<\/td>/);
  assert.match(html, /Cross-check passed \(\d+\)/);
  assert.match(
    html,
    /<th scope="row">Testril<\/th><td id="testril-fees">\$0\.013<\/td><td>Minutes, three MCP queries<\/td><td>None<\/td>/,
  );
  assert.doesNotMatch(html, /could not load|No API key or subscription/);
});
