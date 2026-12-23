import {
  scope,
  maxPages,
  atoms,
  chargeCap,
  depositCap,
  validateRows,
  validateCounterparties,
} from "../public/model.js";
import { selectOffer, paymentPlan } from "../public/payments.js";
import { confirmedReceipt, nansenRows } from "./providers.mjs";
import { failure, describeFailure } from "./errors.mjs";
import { nansenCounterparties } from "./transfer-total.mjs";

function rejectPayment(run, reason, differed) {
  console.error(
    JSON.stringify({
      demo: "pool-flows",
      run: run.id,
      reason,
      ...(differed?.length ? { differed } : {}),
    }),
  );
  throw failure(reason);
}
function differedKeys(expected, actual) {
  return [
    ...new Set([...Object.keys(expected ?? {}), ...Object.keys(actual ?? {})]),
  ].filter(
    (key) => JSON.stringify(expected?.[key]) !== JSON.stringify(actual?.[key]),
  );
}
const actions = [
  "bind",
  "coverage",
  "read",
  "materialize",
  "job",
  "provenance",
  "transactions",
  "counterparties",
  "source-provenance",
];
const uuid = /^[0-9a-f]{8}-[0-9a-f-]{27}$/;
export function newRun(
  payer,
  window = "day",
  id = crypto.randomUUID(),
  method = "transactions",
  sessionPayer = null,
) {
  if (
    typeof payer !== "string" ||
    !/^0x[0-9a-f]{40}$/i.test(payer) ||
    (sessionPayer !== null && !/^0x[0-9a-f]{40}$/i.test(sessionPayer)) ||
    !uuid.test(id)
  )
    throw failure("INVALID_REQUEST");
  try {
    scope(window, method);
  } catch {
    throw failure("INVALID_REQUEST");
  }
  return {
    id,
    payer,
    sessionPayer,
    window,
    method,
    created: Date.now(),
    charges: "0",
    deposits: "0",
    bound: null,
    job: null,
    challenge: null,
    pending: null,
    stopped: false,
    operations: [],
  };
}
export function publicRun(run) {
  return {
    id: run.id,
    payer: run.payer,
    sessionPayer: run.sessionPayer ?? null,
    window: run.window,
    method: run.method ?? "transactions",
    charges: run.charges,
    deposits: run.deposits,
    stopped: run.stopped,
    pending: run.pending,
    operations: run.operations,
  };
}
// A signed materialize whose 402 is `materialize_holes_taken` (or, until
// production ships that code, a plain `payment_required`) and has no receipt
// is a refusal: another buyer took part of its holes since the quote. Any
// other error code, receipt or transport failure keeps the payment uncertain.
function refusedWithFreshQuote(provider, action, result) {
  return (
    provider === "testril" &&
    action === "materialize" &&
    result.challenge?.x402Version === 2 &&
    (result.challenge.error === "materialize_holes_taken" ||
      result.challenge.error === "payment_required") &&
    !result.receipt
  );
}
export async function execute(run, input, { providers, persist }) {
  if (!input || typeof input !== "object") throw failure("INVALID_REQUEST");
  const totals = run.method === "totals";
  const provider = ["transactions", "counterparties"].includes(input.action)
    ? "nansen"
    : "testril";
  const details = { provider, operation: input.action };
  if (
    !input ||
    Object.keys(input).some(
      (k) => !["action", "page", "payment", "id", "cursor"].includes(k),
    ) ||
    !actions.includes(input.action) ||
    (input.action === "transactions" && totals) ||
    (["counterparties", "source-provenance"].includes(input.action) &&
      !totals) ||
    !uuid.test(input.id)
  )
    throw failure("INVALID_REQUEST");
  if (
    run.hour !== undefined || // Older hourly purchases remain inspectable, never replayed.
    run.stopped ||
    run.pending ||
    Date.now() - run.created > 3600000 ||
    run.operations.length >= 128
  )
    throw failure("RUN_STOPPED");
  if (run.operations.some((o) => o.id === input.id))
    throw failure("RUN_STOPPED");
  const report = run.report ?? scope(run.window, run.method);
  if (input.action !== "bind" && provider === "testril" && !run.bound)
    throw failure("INVALID_REQUEST");
  if (
    provider === "nansen" &&
    (!Number.isSafeInteger(input.page) ||
      input.page < 1 ||
      input.page > maxPages)
  )
    throw failure("INVALID_REQUEST");
  if (
    input.cursor !== undefined &&
    (input.action !== "read" ||
      typeof input.cursor !== "string" ||
      !input.cursor ||
      input.cursor.length > 4096)
  )
    throw failure("INVALID_REQUEST");
  if (input.action === "job" && !run.job) throw failure("INVALID_REQUEST");
  if (input.action === "source-provenance" && !run.sourceBound)
    throw failure("INVALID_REQUEST");
  const args = {
    bound_function_id: run.bound,
    from_time: report.from_time,
    to_time: report.to_time,
    ...(input.cursor !== undefined && { cursor: input.cursor }),
  };
  const saved = run.challenge;
  let paymentRecord, paidBy;
  const save = async () => {
    try {
      await persist(run);
    } catch {
      throw failure("STATE_UNAVAILABLE");
    }
  };
  const started = performance.now();
  if (input.payment) {
    if (!saved) rejectPayment(run, "PAYMENT_QUOTE_MISSING");
    if (
      saved.action !== input.action ||
      saved.page !== input.page ||
      saved.cursor !== input.cursor
    )
      rejectPayment(run, "PAYMENT_QUOTE_ACTION_OR_PAGE");
    if (Date.now() - saved.at > 90000)
      rejectPayment(run, "PAYMENT_QUOTE_EXPIRED");
    if (
      JSON.stringify(saved.accepted) !== JSON.stringify(input.payment.accepted)
    )
      rejectPayment(
        run,
        "PAYMENT_QUOTE_DETAILS",
        differedKeys(saved.accepted, input.payment.accepted),
      );
    // Nansen's one-off authorizations may come from the run's temporary key.
    const from = input.payment.payload?.authorization?.from;
    if (
      provider === "nansen" &&
      ![run.payer, run.sessionPayer].some(
        (a) => a && a.toLowerCase() === from?.toLowerCase(),
      )
    )
      rejectPayment(run, "PAYMENT_SIGNER");
    paidBy = provider === "nansen" ? from : run.payer;
    const deposit = input.payment.payload?.deposit?.amount ?? "0";
    if (deposit !== saved.plan.depositAmount)
      rejectPayment(run, "PAYMENT_QUOTE_DETAILS", ["deposit"]);
    if (saved.accepted.scheme === "batch-settlement") {
      const differed = [
        ...(JSON.stringify(input.payment.payload?.channelConfig) !==
        JSON.stringify(saved.plan.config)
          ? ["channelConfig"]
          : []),
        ...(input.payment.payload?.voucher?.channelId !== saved.plan.channelId
          ? ["channelId"]
          : []),
        ...(input.payment.payload.voucher.maxClaimableAmount !==
        saved.plan.maximum
          ? ["maxClaimableAmount"]
          : []),
      ];
      if (differed.length)
        rejectPayment(run, "PAYMENT_QUOTE_DETAILS", differed);
    }
    const charges = atoms(run.charges) + atoms(saved.accepted.amount),
      deposits = atoms(run.deposits) + atoms(deposit);
    if (charges > atoms(chargeCap) || deposits > atoms(depositCap))
      throw failure("LIMIT_EXCEEDED");
    paymentRecord = {
      id: input.id,
      provider,
      action: input.action,
      amount: saved.accepted.amount,
      deposit,
      confirmed: false,
      receipt: null,
    };
    run.charges = charges.toString();
    run.deposits = deposits.toString();
    run.operations.push(paymentRecord);
    run.pending = input.id;
    run.challenge = null;
    await save(); // Persist the intent before forwarding a signature.
  } else if (
    saved &&
    saved.action === input.action &&
    saved.page === input.page &&
    saved.cursor === input.cursor &&
    Date.now() - saved.at < 90000
  ) {
    return { outcome: "payment_required", ...saved };
  }
  let result;
  try {
    if (provider === "nansen")
      result = await providers.nansen(
        run.window,
        input.page,
        input.payment,
        run.method,
      );
    else {
      const requests = {
        bind: [
          "bind",
          {
            chain_id: 1,
            function_slug: report.function_slug,
            params: totals
              ? {
                  dependency: { wallet: report.wallet, tokens: [report.token] },
                  by: "day",
                }
              : { wallet: report.wallet, tokens: [report.token] },
          },
        ],
        coverage: [
          "inspect",
          { subject: "bound_function", bound_function_id: run.bound },
        ],
        job: ["inspect", { subject: "job", job_id: run.job }],
        read: ["read", args],
        materialize: ["materialize", args],
        provenance: ["provenance", args],
        "source-provenance": [
          "provenance",
          { ...args, bound_function_id: run.sourceBound },
        ],
      };
      result = await providers.testril(
        ...requests[input.action],
        input.payment,
      );
    }
    if (input.payment) {
      if (refusedWithFreshQuote(provider, input.action, result)) {
        // Testril answered the signed payment with a fresh quote and no
        // receipt: nothing settled. Release the reservation so the visitor
        // can look at the day again instead of being locked out.
        paymentRecord.refused = true;
        run.charges = (
          atoms(run.charges) - atoms(paymentRecord.amount)
        ).toString();
        run.deposits = (
          atoms(run.deposits) - atoms(paymentRecord.deposit)
        ).toString();
        run.pending = null;
        run.challenge = null;
        await save();
        return {
          outcome: "payment_refused",
          payment: paymentRecord,
          elapsedMs: Math.round(performance.now() - started),
        };
      }
      paymentRecord.receipt = result.receipt;
      paymentRecord.confirmed = confirmedReceipt(
        result.receipt,
        paymentRecord.amount,
        paidBy,
      );
      run.pending = paymentRecord.confirmed ? null : input.id;
      run.stopped = !paymentRecord.confirmed;
      await save();
      if (!paymentRecord.confirmed) throw failure("PAYMENT_UNCERTAIN", details);
    }
    if (result.challenge) {
      let accepted, plan;
      try {
        accepted = selectOffer(result.challenge, provider);
        if (provider === "nansen" && accepted.maxTimeoutSeconds < 150)
          throw new Error("Short payment validity");
        let channels = [];
        if (accepted.scheme === "batch-settlement") {
          const r = await providers.testril("inspect", {
            subject: "channels",
            payer: run.payer,
            network: "eip155:8453",
          });
          if (r.value?.outcome !== "success")
            throw new Error("Channel inspection failed");
          channels = r.value.channels;
        }
        plan = paymentPlan(accepted, channels, run.payer);
      } catch {
        throw failure("PROVIDER_INVALID_RESPONSE", details);
      }
      if (
        atoms(run.charges) + atoms(accepted.amount) > atoms(chargeCap) ||
        atoms(run.deposits) + atoms(plan.depositAmount) > atoms(depositCap)
      )
        throw failure("LIMIT_EXCEEDED");
      run.challenge = {
        action: input.action,
        ...(input.page ? { page: input.page } : {}),
        ...(input.cursor !== undefined && { cursor: input.cursor }),
        at: Date.now(),
        accepted,
        plan,
        challenge: result.challenge,
      };
      await save();
      return { outcome: "payment_required", ...run.challenge };
    }
    let value;
    try {
      if (provider === "nansen") {
        if (result.status !== 200)
          throw new Error("Nansen refused the request");
        value = totals
          ? nansenCounterparties(result.text, report, input.page)
          : nansenRows(result.text, report);
        if (value.pagination.page !== input.page) throw new Error("Wrong page");
      } else {
        value = result.value;
        if (input.action === "read" && value?.kind === "range_unavailable") {
          value = {
            outcome: "error",
            kind: "range_unavailable",
            inProgress: Boolean(value.materializing?.length),
          };
        } else {
          if (value?.outcome === "error") {
            if (input.action === "bind")
              throw failure("TESTRIL_BINDING_REJECTED", {
                functionSlug: report.function_slug,
                reason: [
                  "invalid_params",
                  "function_not_found",
                  "unsupported_chain",
                ].includes(value.kind)
                  ? value.kind
                  : "unknown",
              });
            throw failure("PROVIDER_REFUSED", details);
          }
          if (value?.outcome !== "success")
            throw new Error("Testril refused the request");
          if (input.action === "bind") {
            if (!/^sha256:[a-f0-9]{64}$/.test(value.bound_function_id))
              throw new Error("Invalid binding");
            run.bound = value.bound_function_id;
            value = { bound_function_id: run.bound };
          }
          if (input.action === "read") {
            // A read answers one page and names the next with `next_cursor`.
            // Return this page with its cursor; the runner asks for each next
            // page (quoted and paid on its own) until the cursor is empty.
            const nextCursor =
              provider === "testril" &&
              typeof value.next_cursor === "string" &&
              value.next_cursor !== ""
                ? value.next_cursor
                : null;
            if (
              provider === "testril" &&
              value.next_cursor !== undefined &&
              value.next_cursor !== null &&
              typeof value.next_cursor !== "string"
            )
              throw new Error("Invalid read cursor");
            value = {
              rows: totals
                ? validateCounterparties(value.values, report)
                : validateRows(value.values, report, provider),
              ...(nextCursor && { next_cursor: nextCursor }),
            };
          }
          if (input.action === "materialize") {
            if (!/^job:\d+$/.test(value.job?.job_id))
              throw new Error("Invalid job");
            run.job = value.job.job_id;
            value = { job_id: run.job };
          }
          if (input.action === "coverage") {
            if (totals) {
              const dependencies = value.dependencies;
              if (
                !Array.isArray(dependencies) ||
                dependencies.length !== 1 ||
                dependencies[0].function_slug !== "erc20.wallet_transfers" ||
                !/^sha256:[a-f0-9]{64}$/.test(dependencies[0].bound_function_id)
              )
                throw new Error("Invalid transfer dependency");
              run.sourceBound = dependencies[0].bound_function_id;
            }
            const jobs = (value.active_jobs ?? []).filter((id) =>
              /^job:\d+$/.test(id),
            );
            if (jobs.length) run.job = jobs[0];
            value = {
              materialized: value.materialized ?? [],
              activeJobs: jobs,
            };
          }
          if (input.action === "job")
            value = {
              state: value.state,
              done: value.blocks_done,
              total: value.blocks_total,
            };
          if (input.action === "provenance" && totals) {
            if (
              value.bound_function_id !== run.bound ||
              value.chain_id !== 1 ||
              value.from_time !== report.from_time ||
              value.to_time !== report.to_time ||
              value.computation?.id !== "erc20.wallet_counterparties" ||
              value.computation?.kind !== "function" ||
              value.computation?.version !== 1 ||
              value.orphaned?.length ||
              !Array.isArray(value.sources) ||
              value.sources.length !== 1
            )
              throw new Error("Invalid daily provenance");
            const source = value.sources[0];
            if (
              source.kind !== "rows" ||
              source.chain_id !== 1 ||
              source.bound_function_id !== run.sourceBound ||
              source.from_block !== report.from_block ||
              source.to_block !== report.to_block
            )
              throw new Error("Invalid daily source range");
            value = {
              outcome: "success",
              bound_function_id: run.bound,
              chain_id: 1,
              from_time: report.from_time,
              to_time: report.to_time,
              computation: {
                kind: "function",
                id: "erc20.wallet_counterparties",
                version: 1,
              },
              sources: [
                {
                  kind: "rows",
                  chain_id: 1,
                  bound_function_id: run.sourceBound,
                  from_block: source.from_block,
                  to_block: source.to_block,
                },
              ],
            };
          } else if (
            ["provenance", "source-provenance"].includes(input.action)
          ) {
            const bound =
              input.action === "source-provenance"
                ? run.sourceBound
                : run.bound;
            if (
              !Array.isArray(value.blocks) ||
              value.bound_function_id !== bound ||
              value.blocks.length > report.to_block - report.from_block ||
              value.chain_id !== 1 ||
              value.from_block !== report.from_block ||
              value.to_block !== report.to_block ||
              value.block_count !== value.blocks.length ||
              !/^sha256:[a-f0-9]{64}$/.test(value.digest) ||
              value.computation?.id !== "erc20.wallet_transfers" ||
              value.computation?.kind !== "function" ||
              ![1, 2].includes(value.computation?.version) ||
              value.orphaned?.length
            )
              throw new Error("Invalid provenance");
            const blocks = value.blocks.map((b) => {
              if (
                !Number.isSafeInteger(b.number) ||
                b.number < report.from_block ||
                b.number >= report.to_block ||
                !/^0x[a-f0-9]{64}$/.test(b.block_hash)
              )
                throw new Error("Invalid block");
              return { number: b.number, block_hash: b.block_hash };
            });
            value = {
              outcome: "success",
              bound_function_id: bound,
              chain_id: 1,
              from_block: report.from_block,
              to_block: report.to_block,
              block_count: blocks.length,
              blocks,
              digest: value.digest,
              computation: {
                kind: "function",
                id: "erc20.wallet_transfers",
                version: value.computation.version,
              },
            };
          }
        }
      }
    } catch (error) {
      if (describeFailure(error)) throw error;
      throw failure("PROVIDER_INVALID_RESPONSE", details);
    }
    run.challenge = null;
    await save();
    return {
      outcome: "success",
      value,
      payment: paymentRecord ?? null,
      elapsedMs: Math.round(performance.now() - started),
    };
  } catch (error) {
    run.stopped = true;
    if (input.payment && run.pending) run.pending = input.id;
    const primary = describeFailure(error)
      ? error
      : failure(
          input.payment && !paymentRecord.confirmed
            ? "PAYMENT_UNCERTAIN"
            : "PROVIDER_UNAVAILABLE",
          details,
        );
    try {
      await save();
    } catch {
      /* The pre-submission intent remains the durable fallback. */
    }
    throw primary;
  }
}
