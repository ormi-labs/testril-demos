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
  assert.match(html, /<title>USDC Depeg Replay · Testril demos<\/title>/);
  assert.match(html, /<h1 id="demo-title">USDC Depeg Replay<\/h1>/);
  assert.match(html, /src="build\/app\.js"/);

  for (const label of ["About", "Costs"])
    assert.match(
      html,
      new RegExp(`<details class="method">\\s*<summary>${label}</summary>`),
    );
  assert.doesNotMatch(html, /Spending limits/);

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
