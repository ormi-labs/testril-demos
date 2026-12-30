import { bindsAt, shape } from "./report.mjs";
import { check } from "./check.mjs";
import { fetchRows, newRun } from "./fetch.mjs";
import { describeFailure } from "./errors.mjs";

export function report(fetched, binds) {
  let checks;
  try {
    checks = { ok: true, passed: check(fetched, binds) };
  } catch (error) {
    checks = { ok: false, error: error.message };
  }
  return { view: shape(fetched, binds), checks };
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
    run.data = fetched;
    run.scope = binds;
    run.metadata = { kind: "live" };
    run.state = "done";
  } catch (error) {
    run.error = describeFailure(error)
      ? error.message
      : "The trail could not finish.";
    run.failure = describeFailure(error);
    run.state = "failed";
  } finally {
    run.finishedAt = new Date().toISOString();
    await testril?.close().catch(() => {});
  }
  return run;
}
