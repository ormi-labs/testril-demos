import { readFile, writeFile } from "node:fs/promises";
import { report } from "../src/press.mjs";
import { fixtureBinds, fixtureFetched } from "./fixture.mjs";

const target = new URL("../recordings/historical-run.json", import.meta.url);
const existing = await readFile(target, "utf8").then(JSON.parse, () => null);
if (existing && existing.metadata?.kind !== "fixture") {
  console.error("Refusing to overwrite a real recording.");
  process.exit(1);
}

const data = fixtureFetched();
await writeFile(
  target,
  JSON.stringify(
    {
      metadata: { kind: "fixture" },
      state: "done",
      scope: fixtureBinds,
      data,
      report: report(data, fixtureBinds),
    },
    null,
    2,
  ) + "\n",
);
