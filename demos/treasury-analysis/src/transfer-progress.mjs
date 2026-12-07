import { progressSteps, rpcSteps } from "../public/progress-steps.js";

const keys = ["prepare", "broadcast", "confirm", "materialize", "pay", "read"];

function category(name) {
  if (name === "RPC transaction preparation and signing") return "prepare";
  if (name === "RPC broadcast") return "broadcast";
  if (name === "RPC receipt wait and block verification") return "confirm";
  if (name.startsWith("Testril read ")) return "read";
  if (
    name.startsWith("Testril materialize ") ||
    name === "Testril inspect job" ||
    name === "Materialization polling sleep"
  )
    return "materialize";
  if (
    name === "Settle Testril payment" ||
    name === "Testril inspect channels" ||
    name === "Sign Testril payment"
  )
    return "pay";
}

// Wall-clock time with sub-millisecond precision, comparable across processes
// and with the performance.now() durations in transfer-timing.mjs.
const wallClock = () => performance.timeOrigin + performance.now();

// Local activity only: no amounts, signatures, RPC responses, or paid reads.
// Times are wall-clock so a Send resumed in a later process keeps its
// original start.
export function createTransferProgress(revision) {
  let outcome = "running";
  let resources = new Map();
  const phases = { rpc: {}, testril: {} };
  const steps = Object.fromEntries(
    keys.map((key) => [key, { active: 0, started: false, complete: false }]),
  );
  return {
    // A resumed Send reports the RPC steps its journal shows as finished.
    resume({ completed = [], startedAt } = {}) {
      if (outcome !== "running") return;
      for (const key of completed.filter((key) => rpcSteps.includes(key)))
        Object.assign(steps[key], { started: true, complete: true });
      if (Number.isFinite(startedAt)) phases.rpc.start = startedAt;
    },
    async track(name, operation) {
      const key = category(name);
      const step = steps[key];
      if (!step || outcome !== "running") return operation();
      const rpc = rpcSteps.includes(key);
      if (rpc) phases.rpc.start ??= wallClock();
      step.started = true;
      step.active++;
      try {
        const result = await operation();
        if (rpc) step.complete = true;
        return result;
      } finally {
        step.active--;
      }
    },
    expectReads(windows) {
      if (outcome !== "running") return;
      resources = new Map(
        windows.map((window) => [JSON.stringify(window), {}]),
      );
    },
    readPhase(id, block, phase) {
      const resource = resources.get(JSON.stringify([id, block]));
      if (!resource || outcome !== "running") return;
      resource.materialize = true;
      if (phase === "paid" || phase === "done") resource.pay = true;
      if (phase === "done") resource.read = true;
      for (const key of ["materialize", "pay", "read"])
        steps[key].complete = [...resources.values()].every((r) => r[key]);
    },
    transferred() {
      phases.rpc.start ??= wallClock();
      phases.rpc.end = wallClock();
      phases.rpc.complete = true;
    },
    refreshing() {
      phases.testril.start = wallClock();
    },
    finish(result) {
      outcome = result;
      for (const phase of Object.values(phases)) {
        if (phase.start !== undefined) phase.end ??= wallClock();
      }
      phases.testril.complete = result === "success";
    },
    snapshot() {
      return {
        revision,
        outcome,
        phases: Object.fromEntries(
          Object.entries(phases).map(([key, phase]) => [
            key,
            {
              started: phase.start !== undefined,
              complete: !!phase.complete,
              elapsedMs:
                phase.start === undefined
                  ? 0
                  : (phase.end ?? wallClock()) - phase.start,
            },
          ]),
        ),
        steps: progressSteps(steps, outcome),
      };
    },
  };
}
