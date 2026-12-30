import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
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
  assert.match(html, /<title>Hack Investigation · Testril demos<\/title>/);
  assert.match(
    html,
    /<h1 id="demo-title">Hack Investigation<\/h1>\s*<p id="subtitle">The Bybit theft, Feb 2025<\/p>/,
  );
  assert.match(
    html,
    /<h2 id="question-title">Where did the stolen funds go\?<\/h2>/,
  );
  assert.match(html, /src="build\/app\.js"/);
  assert.match(html, /<strong>Recorded run pending<\/strong>/);
  assert.match(html, /<aside id="pending-notice" role="note" hidden>/);
  assert.match(html, /<details id="wallet-details" hidden>/);
  assert.match(html, /<details id="background">\s*<summary>Background</);
  assert.doesNotMatch(html, /spending cap/i);
  assert.match(
    html,
    /id="escrow-note">\s*A fresh escrow channel on Base is funded[\s\S]*?withdraw it later on\s+Base\s+in two transactions an hour apart/,
  );
  assert.match(
    html,
    /<p id="context">Ethereum · 21 Feb – 4 Mar 2025 \(UTC\)<\/p>/,
  );
  assert.match(
    html,
    /<details id="cost-sources">\s*<summary>Sources &amp; Assumptions/,
  );
  assert.match(html, /per the FBI|Per the FBI/);

  assert.match(html, /role="tablist" aria-label="Run mode"/);
  assert.match(
    html,
    /id="run-panel" role="tabpanel" aria-labelledby="recorded"/,
  );
  assert.match(html, /id="live-controls" hidden/);

  const css = await fetch(`${url}/style.css`);
  assert.equal(css.status, 200);
  assert.match(css.headers.get("content-type"), /^text\/css\b/);
  const recording = await fetch(`${url}/recordings/historical-run.json`);
  assert.equal(recording.status, 200);
  assert.equal((await fetch(`${url}/.env`)).status, 404);
  assert.equal((await fetch(`${url}/package.json`)).status, 404);

  if (built) {
    const bundle = await fetch(`${url}/build/app.js`);
    assert.equal(bundle.status, 200);
    assert.ok((await bundle.text()).length > 0);
  }
});
