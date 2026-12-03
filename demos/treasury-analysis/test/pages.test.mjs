import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createApp } from "../src/server.mjs";

async function serve(t, options) {
  const server = createApp(options);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

test("the Move Money page is served with its styles, CSP, and no secrets", async (t) => {
  const url = await serve(t);
  const page = await fetch(url);
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-type"), /^text\/html\b/);
  assert.match(
    page.headers.get("content-security-policy"),
    /script-src 'self'/,
  );
  const html = await page.text();
  assert.match(html, /<title>Move Money · A Testril demo<\/title>/);
  assert.match(html, /<h1 id="question">Move Money<\/h1>/);
  assert.match(html, /src="\/app\.js"/);

  const script = await fetch(`${url}/app.js`);
  assert.equal(script.status, 200);
  assert.match(script.headers.get("content-type"), /^text\/javascript\b/);
  assert.ok((await script.text()).length > 0);

  const css = await fetch(`${url}/style.css`);
  assert.equal(css.status, 200);
  assert.match(css.headers.get("content-type"), /^text\/css\b/);

  assert.equal((await fetch(`${url}/.env`)).status, 404);
  assert.equal((await fetch(`${url}/package.json`)).status, 404);
});
