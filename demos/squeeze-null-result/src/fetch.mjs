import { failure } from "./errors.mjs";
import { succeeded } from "./testril.mjs";

const delay = (ms) => new Promise((done) => setTimeout(done, ms));
const refusedWithFreshQuote = ["materialize_holes_taken"];
const materializeTries = 3;
function jobProgress(job) {
  const key = Object.keys(job).find((name) => name.endsWith("_done"));
  if (!key) return { done: 0, total: 1, unit: null };
  const unit = key.slice(0, -"_done".length);
  return { done: job[key], total: job[`${unit}_total`], unit };
}

async function waitForJob(testril, jobId, progress, pollMs) {
  for (;;) {
    const job = succeeded(
      await testril.call("inspect", { subject: "job", job_id: jobId }),
      "inspect",
    );
    Object.assign(progress, jobProgress(job));
    if (job.state === "done") return;
    if (job.state === "failed" || job.state === "cancelled")
      throw failure("PROVIDER_UNAVAILABLE", {
        provider: "testril",
        operation: "job",
      });
    await delay(pollMs);
  }
}

async function prepare(testril, id, window, progress, pay, pollMs) {
  for (let tries = 1; ; tries++) {
    const prepared = await testril.call("materialize", {
      bound_function_id: id,
      ...window,
    });
    pay(prepared);
    if (prepared.outcome === "success") {
      progress.jobId = prepared.job.job_id;
      return waitForJob(testril, progress.jobId, progress, pollMs);
    }
    if (refusedWithFreshQuote.includes(prepared.error)) {
      if (tries < materializeTries) continue;
      throw failure("PROVIDER_REFUSED", {
        provider: "testril",
        operation: "materialize",
        kind: prepared.error,
      });
    }
    const next =
      prepared.kind === "state" ? prepared.remedy?.[0]?.call : undefined;
    if (next?.tool === "read") return;
    if (next?.tool !== "inspect" || !next.arguments.job_id)
      succeeded(prepared, "materialize");
    progress.jobId = next.arguments.job_id;
    await waitForJob(testril, progress.jobId, progress, pollMs);
  }
}

// The MCP server drains its internal cursors and caps each reply at 8,000
// rows. Dense ranges can ask us to shorten to_block before offering a quote.
const pageBlocks = 14000;

async function readWindow(testril, id, range, onCharge) {
  const rows = [];
  for (let from = range.from_block; from < range.to_block;) {
    let to = Math.min(from + pageBlocks, range.to_block);
    for (;;) {
      const answer = await testril.call("read", {
        bound_function_id: id,
        from_block: from,
        to_block: to,
      });
      onCharge(answer);
      const end = Number(
        answer.message?.match(/end the window at `to_block` (\d+)/)?.[1],
      );
      if (answer.kind === "invalid_params" && end > from && end < to) {
        to = end;
        continue;
      }
      succeeded(answer, "read");
      if (answer.next_cursor)
        throw failure("PROVIDER_INVALID_RESPONSE", {
          provider: "testril",
          operation: "read",
        });
      rows.push(...answer.values);
      from = to;
      break;
    }
  }
  return rows;
}

export async function fetchRows({
  binds,
  windows,
  testril,
  run,
  pollMs = 2000,
}) {
  const result = Object.fromEntries(windows.map(({ id }) => [id, {}]));
  const pay = (answer) => {
    if (answer.receipt?.state === "paid")
      run.spentAtoms = (
        BigInt(run.spentAtoms) + BigInt(answer.receipt.amount.atoms)
      ).toString();
  };
  for (const { name, function_slug, params } of binds) {
    const { bound_function_id: id } = succeeded(
      await testril.call("bind", { chain_id: 1, function_slug, params }),
      "bind",
      function_slug,
    );
    for (const window of windows) {
      const offset = name === "flows" ? 1 : 0;
      const range = {
        from_block: window.firstBlock + offset,
        to_block: window.lastBlock + offset,
      };
      await prepare(testril, id, range, {}, pay, pollMs);
      result[window.id][name] = await readWindow(testril, id, range, pay);
    }
  }
  return result;
}
