import { test } from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const skipped =
  /^(?:node_modules|test-results|playwright-report|public\/build)(?:\/|$)|^public\/source\.zip$|^package-lock\.json$|^test\/copy\.test\.mjs$|^recordings\//;

async function sources(directory = root) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const full = resolve(directory, entry.name);
    const path = relative(root, full).replaceAll("\\", "/");
    if (skipped.test(path)) continue;
    if (entry.isDirectory()) files.push(...(await sources(full)));
    else if (/\.(?:html|js|mjs|css|md|json|svg)$/.test(path))
      files.push([path, await readFile(full, "utf8")]);
  }
  return files;
}

// Each phrase is stored as separate words, so this file does not itself
// contain the wording it forbids.
const forbidden = [
  ["up", "to"],
  ["model(?:l)?ed"],
  ["cost[- ]model"],
  ["still", "being", "finalized"],
  ["per[- ]block"],
  ["\\d[\\d,]*", "blocks"],
  ["blocks?", "(?:count|rate)"],
].map((words) => new RegExp(`\\b${words.join("\\s+")}\\b`, "i"));
const flat = (text) => text.replace(/\s+/g, " ");

test("no shipped file uses forbidden pricing wording", async () => {
  for (const [path, text] of await sources())
    for (const pattern of forbidden)
      assert.doesNotMatch(flat(text), pattern, `${path} matches ${pattern}`);
});

test("the pricing copy appears and no spending cap is shown", async () => {
  const read = (path) =>
    readFile(new URL(`../${path}`, import.meta.url), "utf8").then(flat);
  const [html, script, readme] = await Promise.all(
    ["public/index.html", "public/app.js", "README.md"].map(read),
  );
  const quote =
    "Before paying Testril, the agent gets an itemized quote with the exact USDC amount, and it pays only that.";
  for (const text of [html, readme]) assert.ok(text.includes(quote));
  for (const text of [html, script, readme])
    assert.doesNotMatch(text, /spending cap/i);
  for (const [path, text] of await sources())
    if (!path.startsWith("test/"))
      assert.doesNotMatch(text, /spending cap/i, path);
  const gone = [
    "This recorded run paid",
    "Runs with your wallet have",
    "Gateway",
    "$X.XX",
  ];
  for (const [path, text] of await sources()) {
    assert.doesNotMatch(text, /\best\./, `${path} contains "est."`);
    for (const phrase of gone)
      assert.ok(!text.includes(phrase), `${path} contains "${phrase}"`);
  }
});

test("the FBI attribution is never an unqualified fact", async () => {
  for (const [path, text] of await sources().then((files) =>
    files.filter(([name]) => /\.(?:html|md|js)$/.test(name)),
  )) {
    const flatText = flat(text);
    for (const match of flatText.matchAll(
      /North Korea|Lazarus|TraderTraitor/g,
    )) {
      const around = flatText.slice(
        Math.max(0, match.index - 160),
        match.index + 160,
      );
      assert.match(around, /per the FBI/i, `${path} near "${match[0]}"`);
    }
  }
});
