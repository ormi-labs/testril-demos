import { readdir, readFile, writeFile } from "node:fs/promises";
import { zipSync } from "fflate";

const root = new URL("../", import.meta.url);
const files = {};
const excluded = new Set([
  "node_modules",
  "playwright-report",
  "test-results",
  "public/defi-hypothesis-check.zip",
  "public/build",
]);

async function collect(directory = "") {
  const entries = await readdir(new URL(directory, root), {
    withFileTypes: true,
  });
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const path = directory + entry.name;
    if (
      excluded.has(path) ||
      /^\.env(?:\.|$)/.test(path) ||
      entry.name === ".DS_Store"
    )
      continue;
    if (entry.isDirectory()) await collect(path + "/");
    else if (entry.isFile()) {
      files[`defi-hypothesis-check/${path}`] = await readFile(
        new URL(path, root),
      );
    }
  }
}

await collect();
await writeFile(
  new URL("public/defi-hypothesis-check.zip", root),
  zipSync(files, { level: 6 }),
);
