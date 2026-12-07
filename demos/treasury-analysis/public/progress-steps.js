// One status model for a live Send, shared by the server and the browser.
// Steps run in order, so a step that has started proves the steps before it
// finished, even when a resumed invocation only saw the later ones. The
// Testril reads start after the transfer is confirmed, and a successful Send
// finished every step it needed.
export const rpcSteps = ["prepare", "broadcast", "confirm"];
export const testrilSteps = ["materialize", "pay", "read"];
const allSteps = [...rpcSteps, ...testrilSteps];
const done = { active: 0, started: true, complete: true };

export function progressSteps(steps = {}, outcome = "running") {
  const result = Object.fromEntries(
    allSteps.map((key) => [
      key,
      { active: 0, started: false, complete: false, ...steps[key] },
    ]),
  );
  const reached = (key) => result[key].started || result[key].complete;
  let later = outcome === "success" || testrilSteps.some((key) => reached(key));
  for (const key of [...rpcSteps].reverse()) {
    if (later) Object.assign(result[key], done);
    later ||= reached(key);
  }
  if (outcome === "success")
    for (const key of testrilSteps)
      Object.assign(result[key], { active: 0, complete: true });
  return result;
}

export function stepState(step) {
  if (step.complete) return step.started ? "Complete" : "Not needed";
  if (step.active > 0) return "In progress";
  return step.started ? "Waiting" : "Pending";
}
