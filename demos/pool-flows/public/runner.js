import {
  scope,
  atoms,
  chargeCap,
  depositCap,
  maxPages,
  maxRows,
} from "./model.js";

class Stop extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}
const paymentRejectionMessages = {
  PAYMENT_QUOTE_MISSING: "This payment does not match a stored quote.",
  PAYMENT_QUOTE_ACTION_OR_PAGE:
    "This payment is for a different action or page than the stored quote.",
  PAYMENT_QUOTE_EXPIRED: "The payment quote expired.",
  PAYMENT_QUOTE_DETAILS: "The payment details do not match the stored quote.",
  PAYMENT_SIGNER:
    "The payment was not signed by this run's wallet or temporary key.",
};
const paymentGuidance = "Check any submitted payment before another run.";
// Testril refused a signed payment and settled nothing; the caller re-checks
// the day before deciding whether to pay again.
class Refused extends Error {}
const phaseFor = (action) =>
  ["bind", "coverage", "materialize", "job"].includes(action)
    ? "preparation"
    : ["provenance", "source-provenance"].includes(action)
      ? "provenance"
      : "query";
export async function runComparison({
  window,
  method = "transactions",
  payer,
  request,
  approve,
  sign,
  session = null,
  persist,
  onChange = () => {},
  sleep = (ms) => new Promise((done) => setTimeout(done, ms)),
}) {
  const run = {
    schemaVersion: 1,
    kind: "live",
    status: "running",
    createdAt: new Date().toISOString(),
    scope: scope(window, method),
    method,
    payer,
    sessionPayer: session?.address ?? null,
    id: null,
    pending: null,
    refusals: [],
    providers: Object.fromEntries(
      ["testril", "nansen"].map((name) => [
        name,
        {
          status: "waiting",
          rows: [],
          payments: [],
          events: [],
          timing: {
            query: 0,
            preparation: 0,
            provenance: 0,
            wallet: 0,
            total: 0,
          },
        },
      ]),
    ),
  };
  const save = async () => {
    try {
      await persist(run);
    } catch {
      throw new Stop(
        "STATE_UNAVAILABLE",
        "Could not save the run. Further payments are blocked.",
      );
    }
    onChange(run);
  };
  const started = performance.now();
  let active;
  let nansenCalls = 0;
  async function action(provider, name, page, cursor) {
    const target = run.providers[provider],
      phase = phaseFor(name),
      id = crypto.randomUUID();
    active = target;
    target.stage = name;
    target.status = "running";
    await save();
    const body = {
      action: name,
      id,
      ...(page ? { page } : {}),
      ...(cursor ? { cursor } : {}),
    };
    const start = performance.now();
    let wait = 0;
    let reply = await request(`api/runs/${run.id}/step`, body);
    if (reply.outcome === "payment_required") {
      const payments = Object.values(run.providers).flatMap((p) => p.payments);
      if (
        payments.reduce((s, p) => s + atoms(p.amount), 0n) +
          atoms(reply.accepted.amount) >
          atoms(chargeCap) ||
        payments.reduce((s, p) => s + atoms(p.depositAmount), 0n) +
          atoms(reply.plan.depositAmount) >
          atoms(depositCap)
      )
        throw new Stop(
          "LIMIT_EXCEEDED",
          "Purchase exceeds the remaining run allowance.",
        );
      target.status = "approval";
      onChange(run);
      const walletStart = performance.now();
      // One approval funds the temporary key that pays all of Nansen's pages.
      const viaSession =
        provider === "nansen" &&
        Boolean(session) &&
        (await session.cover(reply.accepted.amount, nansenCalls - (page - 1)));
      if (
        !viaSession &&
        !(await approve({
          provider,
          action: name,
          phase,
          amount: reply.accepted.amount,
          deposit: reply.plan.depositAmount,
          payTo: reply.accepted.payTo,
        }))
      )
        throw new Stop(
          "CANCELLED",
          "Run cancelled. Earlier purchases are saved.",
        );
      let payment;
      try {
        payment = await (viaSession ? session.sign(reply) : sign(reply));
      } catch {
        throw new Stop(
          "SIGNING_DECLINED",
          "Signing failed or was declined. No payment was sent for this step.",
        );
      }
      wait = performance.now() - walletStart;
      target.timing.wallet += wait;
      payment.extensions = { "payment-identifier": { info: { id } } };
      const record = {
        id,
        phase,
        action: name,
        amount: reply.accepted.amount,
        depositAmount: reply.plan.depositAmount,
        walletMs: wait,
        ...(viaSession ? { via: "session" } : {}),
        confirmed: false,
        receipt: null,
      };
      target.payments.push(record);
      run.pending = { id, provider, action: name };
      await save(); // A durable browser record precedes the signed HTTP request.
      reply = await request(`api/runs/${run.id}/step`, { ...body, payment });
      if (reply.outcome === "payment_refused") {
        target.payments.splice(target.payments.indexOf(record), 1);
        run.refusals.push({
          id,
          provider,
          action: name,
          amount: record.amount,
          depositAmount: record.depositAmount,
        });
        run.pending = null;
        target.status = "running";
        await save();
        throw new Refused();
      }
      if (!reply.payment?.confirmed)
        throw new Stop(
          "PAYMENT_UNCERTAIN",
          "Payment outcome unknown. Check its status before another run.",
        );
      record.confirmed = true;
      record.receipt = reply.payment.receipt;
      run.pending = null;
      await save();
    }
    if (reply.outcome !== "success")
      throw new Stop(
        "REQUEST_FAILED",
        "The provider did not complete this step.",
      );
    const elapsed = Math.round(performance.now() - start - wait);
    target.timing[phase] += elapsed;
    target.events.push({ action: name, phase, elapsedMs: elapsed });
    await save();
    return reply.value;
  }
  async function waitForJob() {
    for (let i = 0; i < 180; i++) {
      const job = await action("testril", "job");
      if (job.state === "done") return;
      if (["failed", "canceled"].includes(job.state))
        throw new Stop(
          "PREPARATION_FAILED",
          "Preparation stopped. Inspect the existing job before buying it again.",
        );
      const wait = performance.now();
      await sleep(1000);
      run.providers.testril.timing.preparation += performance.now() - wait;
    }
    throw new Stop(
      "PREPARATION_PENDING",
      "Preparation is still running. The run stopped without buying it again.",
    );
  }
  try {
    await save();
    const scopeStart = performance.now();
    const created = await request("api/runs", {
      payer,
      window,
      method,
      ...(session ? { sessionPayer: session.address } : {}),
    });
    run.id = created.id;
    if (
      !created.scope ||
      created.scope.from_time !== run.scope.from_time ||
      created.scope.to_time !== run.scope.to_time ||
      created.scope.wallet !== run.scope.wallet ||
      created.scope.token !== run.scope.token ||
      created.scope.chain_id !== run.scope.chain_id ||
      created.scope.decimals !== run.scope.decimals ||
      created.scope.function_slug !== run.scope.function_slug ||
      created.scope.window !== run.scope.window ||
      !Number.isSafeInteger(created.scope.from_block) ||
      !Number.isSafeInteger(created.scope.to_block) ||
      created.scope.from_block < 1 ||
      created.scope.to_block <= created.scope.from_block ||
      created.scope.to_block - created.scope.from_block > 10000
    )
      throw new Stop(
        "INVALID_SCOPE",
        "Could not resolve the day. No purchases were submitted.",
      );
    run.scope = created.scope;
    run.scopeResolutionMs = Math.round(performance.now() - scopeStart);
    await save();
    const t = run.providers.testril,
      tStart = performance.now();
    const bound = await action("testril", "bind");
    run.scope.bound_function_id = bound.bound_function_id;
    t.coverage = await action("testril", "coverage");
    let read = await action("testril", "read");
    for (let attempt = 0; read.kind === "range_unavailable"; attempt++) {
      if (attempt === 3)
        throw new Stop(
          "PREPARATION_CONTENDED",
          "Other visitors kept changing this day's preparation. Nothing was charged for the refused payments. Start again to continue.",
        );
      if (attempt > 0 || read.inProgress) {
        t.coverage = await action("testril", "coverage");
        for (let i = 0; read.inProgress && !t.coverage.activeJobs.length; i++) {
          if (i === 10)
            throw new Stop(
              "PREPARATION_IN_PROGRESS",
              "Preparation is underway but its job could not be found. Wait a moment, then start again.",
            );
          await sleep(1000);
          t.coverage = await action("testril", "coverage");
        }
      }
      if (!t.coverage.activeJobs.length) {
        try {
          await action("testril", "materialize");
        } catch (error) {
          if (!(error instanceof Refused)) throw error;
          // Someone else took part of the day first. Look again before paying.
          read = await action("testril", "read");
          continue;
        }
      }
      await waitForJob();
      read = await action("testril", "read");
    }
    if (!Array.isArray(read.rows))
      throw new Stop("INVALID_RESULT", "Testril did not return transfers.");
    // Follow each next page the read names, as a client reading the whole day would.
    t.rows = [...read.rows];
    const seenCursors = new Set();
    let cursor = read.next_cursor;
    while (typeof cursor === "string" && cursor !== "") {
      if (seenCursors.has(cursor) || seenCursors.size >= 20)
        throw new Stop(
          "INCOMPLETE_REPORT",
          "Testril kept naming another page of this day. The run stopped without presenting a partial day.",
        );
      seenCursors.add(cursor);
      const next = await action("testril", "read", undefined, cursor);
      if (!Array.isArray(next.rows))
        throw new Stop("INVALID_RESULT", "Testril did not return transfers.");
      t.rows.push(...next.rows);
      if (t.rows.length > maxRows)
        throw new Stop(
          "REPORT_TOO_LARGE",
          "The report exceeds this demo's row limit.",
        );
      cursor = next.next_cursor;
    }
    t.provenance = await action("testril", "provenance");
    if (method === "totals")
      t.sourceProvenance = await action("testril", "source-provenance");
    t.status = "done";
    t.timing.total = Math.round(performance.now() - tStart);
    await save();
    const n = run.providers.nansen,
      nStart = performance.now();
    // Nansen charges per page of 100 transactions or 1,000 counterparties. One
    // spare page absorbs small differences; anything beyond is approved one by one.
    const pageSize = method === "totals" ? 1000 : 100;
    const units =
      method === "totals"
        ? t.rows.length
        : new Set(t.rows.map((r) => r.tx)).size;
    nansenCalls = Math.min(maxPages, Math.ceil(units / pageSize) + 1);
    for (let page = 1; page <= maxPages; page++) {
      const value = await action(
        "nansen",
        method === "totals" ? "counterparties" : "transactions",
        page,
      );
      if (method === "totals") {
        const seen = new Set(n.rows.map((r) => r.address));
        if (value.rows.some((r) => seen.has(r.address)))
          throw new Stop(
            "INVALID_RESULT",
            "Nansen repeated a counterparty across pages.",
          );
      }
      n.rows.push(...value.rows);
      if (n.rows.length > maxRows)
        throw new Stop(
          "REPORT_TOO_LARGE",
          "The report exceeds this demo's row limit.",
        );
      n.pages = page;
      if (value.pagination.last) {
        n.status = "done";
        break;
      }
    }
    if (n.status !== "done")
      throw new Stop(
        "INCOMPLETE_REPORT",
        "Pagination did not finish within this demo's limits.",
      );
    n.timing.total = Math.round(performance.now() - nStart);
    run.status = "done";
  } catch (error) {
    run.status =
      error instanceof Stop && error.code === "CANCELLED"
        ? "cancelled"
        : "stopped";
    run.error =
      error instanceof Stop
        ? error.message
        : !run.id
          ? "Could not check the day. No data purchases were submitted. Try another day or try again later."
          : `${
              Object.hasOwn(paymentRejectionMessages, error?.code)
                ? paymentRejectionMessages[error.code]
                : "The request could not finish."
            } ${paymentGuidance}`;
    if (typeof error?.ref === "string" && /^[a-f0-9-]{36}$/.test(error.ref)) {
      run.failureReference = error.ref;
      run.error += ` Reference: ${error.ref}.`;
    }
    if (active && active.status !== "done") active.status = "stopped";
    if (run.id && run.pending) {
      try {
        const stored = await request(`api/runs/${run.id}`);
        for (const op of stored.operations) {
          for (const p of Object.values(run.providers).flatMap(
            (p) => p.payments,
          )) {
            if (p.id === op.id) {
              p.confirmed = op.confirmed;
              p.receipt = op.receipt;
            }
          }
        }
        if (!stored.pending) run.pending = null;
      } catch {
        /* Keep the original pending intent if its status is unknown. */
      }
    }
  }
  run.elapsedMs = Math.round(performance.now() - started);
  try {
    await save();
  } catch {
    run.error = "Could not save the run. Download it to keep the evidence.";
    run.status = "stopped";
    onChange(run);
  }
  return run;
}
