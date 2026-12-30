import { failure } from "./errors.mjs";
import { succeeded } from "./testril.mjs";

const hourMs = 3600000;
const delay = (ms) => new Promise((done) => setTimeout(done, ms));
const refusedWithFreshQuote = ["materialize_holes_taken"];
const materializeTries = 3;
const maxPages = 40;
const isoSecond = (ms) => new Date(ms).toISOString().replace(".000Z", "Z");

export function readParts(window, read = {}) {
  if (read.chunk_hours && "from_time" in window) {
    const end = Date.parse(window.to_time);
    const step = read.chunk_hours * hourMs;
    const parts = [];
    for (let from = Date.parse(window.from_time); from < end; from += step)
      parts.push({
        from_time: isoSecond(from),
        to_time: isoSecond(Math.min(from + step, end)),
      });
    return parts;
  }
  return [window];
}

export function newRun(binds) {
  return {
    state: "running",
    startedAt: new Date().toISOString(),
    spentAtoms: "0",
    binds: binds.map((bind) => ({
      name: bind.name,
      function_slug: bind.function_slug,
      step: "waiting",
      done: 0,
      total: 1,
      unit: null,
      pages: 0,
    })),
  };
}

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

const invalidRead = () =>
  failure("PROVIDER_INVALID_RESPONSE", {
    provider: "testril",
    operation: "read",
  });

const charge = (answer) =>
  answer.receipt?.state === "paid" ? BigInt(answer.receipt.amount.atoms) : 0n;

// A read may answer in pages. Each page is quoted and paid on its own, and
// every page must cover the same blocks.
async function readAllPages(testril, id, part, pay, progress) {
  const values = [];
  const cursors = new Set();
  let first;
  let pages = 0;
  for (let cursor; ;) {
    if (pages === maxPages) throw invalidRead();
    const answer = await testril.call("read", {
      bound_function_id: id,
      ...part,
      ...(cursor && { cursor }),
    });
    pay(answer);
    succeeded(answer, "read");
    first ??= answer;
    if (
      answer.from_block !== first.from_block ||
      answer.to_block !== first.to_block
    )
      throw invalidRead();
    values.push(...answer.values);
    pages += 1;
    progress.pages += 1;
    cursor = answer.next_cursor;
    if (cursor === undefined || cursor === null || cursor === "")
      return {
        values,
        from_block: first.from_block,
        to_block: first.to_block,
        pages,
      };
    if (typeof cursor !== "string" || cursors.has(cursor)) throw invalidRead();
    cursors.add(cursor);
  }
}

export async function fetchRows({ binds, testril, run, pollMs = 2000 }) {
  const rows = {};
  const reads = {};
  const pay = (answer) => {
    run.spentAtoms = (BigInt(run.spentAtoms) + charge(answer)).toString();
  };
  for (const [index, bind] of binds.entries()) {
    const progress = run.binds[index];
    progress.step = "binding";
    const { bound_function_id: id } = succeeded(
      await testril.call("bind", {
        function_slug: bind.function_slug,
        chain_id: bind.chain_id,
        params: bind.params,
      }),
      "bind",
      bind.function_slug,
    );
    progress.step = "indexing";
    progress.jobId = null;
    await prepare(testril, id, bind.window, progress, pay, pollMs);
    const parts = readParts(bind.window, bind.read);
    Object.assign(progress, {
      step: "reading",
      done: 0,
      total: parts.length,
      unit: "reads",
    });
    rows[bind.name] = [];
    reads[bind.name] = [];
    for (const part of parts) {
      const read = await readAllPages(testril, id, part, pay, progress);
      rows[bind.name].push(...read.values);
      reads[bind.name].push({
        ...part,
        from_block: read.from_block,
        to_block: read.to_block,
        count: read.values.length,
        pages: read.pages,
      });
      progress.done += 1;
    }
    progress.step = "done";
  }
  return withTokenOwners(binds, { rows, reads });
}

// Token-balance rows omit the owner. Stamp it from the bind, then join the
// per-wallet reads under the name the report already reads.
export function withTokenOwners(binds, fetched) {
  const tokenBinds = binds.filter(
    (bind) => bind.function_slug === "erc20.token_balance",
  );
  if (tokenBinds.length < 2) return fetched;
  const rows = [];
  const reads = [];
  for (const bind of tokenBinds) {
    const owner = bind.params.reads.owners[0].toLowerCase();
    for (const row of fetched.rows[bind.name] ?? [])
      rows.push({ ...row, owner: row.owner ?? owner });
    reads.push(...(fetched.reads[bind.name] ?? []));
    delete fetched.rows[bind.name];
    delete fetched.reads[bind.name];
  }
  fetched.rows["token-balance-2d"] = rows;
  fetched.reads["token-balance-2d"] = reads;
  return fetched;
}
