import { writeFile } from "node:fs/promises";
import { report } from "../src/press.mjs";
import { fixtureBinds, fixtureFetched } from "./fixture.mjs";

const data = fixtureFetched();
await writeFile(
  new URL("../recordings/historical-run.json", import.meta.url),
  JSON.stringify(
    {
      metadata: {
        kind: "fixture",
        label: "FIXTURE — synthetic test data pending a recorded live run",
      },
      state: "done",
      scope: fixtureBinds,
      data,
      report: report(data, fixtureBinds),
    },
    null,
    2,
  ) + "\n",
);
