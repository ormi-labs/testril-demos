import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { createApp } from "../src/server.mjs";
import { listen, close } from "./peers.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));

test("the Pool Volume page is served with its styles, CSP, and no secrets", async (t) => {
  const server = createApp({ env: {}, recordings: [] });
  const url = await listen(server);
  t.after(() => close(server));
  const page = await fetch(url);
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-type"), /^text\/html\b/);
  assert.match(
    page.headers.get("content-security-policy"),
    /script-src 'self'/,
  );
  const html = await page.text();
  assert.match(html, /<title>Pool Volume · Testril demos<\/title>/);
  assert.match(html, /Pool Volume comparison · Testril demos/);
  assert.match(html, /src="build\/app\.js"/);

  const css = await fetch(`${url}/style.css`);
  assert.equal(css.status, 200);
  assert.match(css.headers.get("content-type"), /^text\/css\b/);

  assert.equal((await fetch(`${url}/.env`)).status, 404);
  assert.equal((await fetch(`${url}/package.json`)).status, 404);

  if (existsSync(resolve(root, "public/build/app.js"))) {
    const bundle = await fetch(`${url}/build/app.js`);
    assert.equal(bundle.status, 200);
    assert.match(bundle.headers.get("content-type"), /^text\/javascript\b/);
    assert.ok((await bundle.text()).length > 0);
  }
});
