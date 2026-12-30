import { writeFile } from "node:fs/promises";
import { report } from "../src/press.mjs";
import { fixtureBinds, fixtureFetched } from "./fixture.mjs";

const data = fixtureFetched();
const document = {
  metadata: { kind: "fixture" },
  quotedAtoms: "220000",
  state: "done",
  scope: fixtureBinds,
  data,
  report: report(data, fixtureBinds),
};

// One line per row and per series keeps the recording short enough to read.
function lines(value, depth = 0) {
  const inline = depth >= 4 || typeof value !== "object" || value === null;
  if (inline) return JSON.stringify(value);
  const pad = "  ".repeat(depth + 1);
  const entries = Array.isArray(value)
    ? value.map((item) => lines(item, depth + 1))
    : Object.entries(value).map(
        ([key, item]) => `${JSON.stringify(key)}: ${lines(item, depth + 1)}`,
      );
  const [open, close] = Array.isArray(value) ? "[]" : "{}";
  return entries.length
    ? `${open}\n${pad}${entries.join(`,\n${pad}`)}\n${"  ".repeat(depth)}${close}`
    : `${open}${close}`;
}

// The shipped recording stays a fixture until a paid run replaces it; the
// tests read the same placeholder from test/fixture-recording.json.
for (const path of [
  "../recordings/historical-run.json",
  "./fixture-recording.json",
])
  await writeFile(new URL(path, import.meta.url), lines(document) + "\n");
