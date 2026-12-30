import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { zipSync } from "fflate";

const demo = "bybit-hack-trail";
const root = fileURLToPath(new URL("..", import.meta.url));
const notShipped =
  /^(?:node_modules|test-results|playwright-report|live-smoke-payments\.jsonl|live-smoke-run\.json)(?:\/|$)|^public\/build(?:\/|$)|^public\/source\.zip$/;
const shippedDotFiles = [
  ".env.example",
  ".gitignore",
  ".prettierignore",
  ".prettierrc.json",
];
const hidden = (name) =>
  name.startsWith(".") && !shippedDotFiles.includes(name);

await mkdir(resolve(root, "public/build"), { recursive: true });
await build({
  entryPoints: [resolve(root, "public/app.js")],
  bundle: true,
  format: "esm",
  platform: "browser",
  outfile: resolve(root, "public/build/app.js"),
  logLevel: "warning",
});

const files = {};
async function collect(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const full = resolve(directory, entry.name);
    const path = relative(root, full).replaceAll("\\", "/");
    if (notShipped.test(path) || hidden(entry.name)) continue;
    if (entry.isDirectory()) await collect(full);
    else if (entry.isFile())
      files[`${demo}/${path}`] = new Uint8Array(await readFile(full));
  }
}
await collect(root);
await writeFile(
  resolve(root, "public/source.zip"),
  zipSync(files, { level: 6 }),
);
