import { bindsAt, check, shape } from "./report.mjs";
import { fetchRows, newRun } from "./fetch.mjs";
import { describeFailure } from "./errors.mjs";

export function report(fetched, binds) {
  try {
    const passed = check(fetched, binds);
    return { view: shape(fetched, binds), checks: { ok: true, passed } };
  } catch (error) {
    return { view: null, checks: { ok: false, error: error.message } };
  }
}

export function newPress(now) {
  const binds = bindsAt(now);
  return { binds, run: newRun(binds) };
}

export async function runPress({ binds, run, connect, pollMs }) {
  let testril;
  try {
    testril = await connect();
    const fetched = await fetchRows({ binds, testril, run, pollMs });
    run.report = report(fetched, binds);
    run.state = "done";
  } catch (error) {
    run.error = error.message;
    run.failure = describeFailure(error);
    run.state = "failed";
  } finally {
    run.finishedAt = new Date().toISOString();
    await testril?.close().catch(() => {});
  }
  return run;
}
