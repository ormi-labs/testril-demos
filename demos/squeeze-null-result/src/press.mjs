import recording from "../recordings/historical-run.json" with { type: "json" };
import { describeFailure } from "./errors.mjs";
import { fetchRows } from "./fetch.mjs";
import { matchesRecording, recompute } from "./report.mjs";

export const WALLET_RUN_ENABLED = false;
export const binds = [
  {
    name: "state",
    function_slug: "morpho_blue.market_state",
    params: { morpho_blue: "0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb" },
  },
  {
    name: "flows",
    function_slug: "morpho_blue.vault_reallocations",
    params: { vaults: recording.vaults },
  },
];

export async function runPress({
  connect,
  enabled = WALLET_RUN_ENABLED,
  windows = recording.windows,
  pollMs,
}) {
  if (!enabled)
    return {
      state: "disabled",
      error: "Available once dynamic pricing is live.",
    };
  const run = { startedAt: new Date().toISOString(), spentAtoms: "0" };
  let testril;
  try {
    testril = await connect();
    const data = await fetchRows({ binds, windows, testril, run, pollMs });
    const report = recompute(windows, data);
    return {
      ...run,
      state: "done",
      report,
      matches: matchesRecording(report, recording),
    };
  } catch (error) {
    const failure = describeFailure(error);
    return {
      ...run,
      state: "failed",
      failure,
      error: failure ? error.message : "The run could not finish.",
    };
  } finally {
    await testril?.close().catch(() => {});
  }
}
