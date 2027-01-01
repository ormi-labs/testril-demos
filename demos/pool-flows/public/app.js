import {
  scope,
  dayScope,
  compare,
  compareCounterparties,
  transferCount,
  decimal,
  comparisonCosts,
  evidenceCosts,
  phaseDuration,
  preparationCharge,
  vsTestrilCost,
  vsTestrilTime,
} from "./model.js";
import { ensureBase, signPayment } from "./payments.js";
import {
  batchedPayments,
  forgetSession,
  loadSession,
  newSession,
  saveSession,
  sweep,
  usdcBalance,
} from "./session.js";
import { runComparison } from "./runner.js";
import { openRunJournal, discardPending } from "./run-journal.js";

const $ = (selector) => document.querySelector(selector);
const journalKey = "testril-wallet-statement:last-run";
const stageText = {
  bind: "Connecting",
  coverage: "Checking data",
  read: "Reading transfers",
  materialize: "Preparing data",
  job: "Preparing data",
  provenance: "Reading provenance",
  transactions: "Reading pages",
  counterparties: "Reading daily totals",
  "source-provenance": "Reading source provenance",
};
let current, payer, wallet, journal;
const liveRuns = {};
const pendingRun = () => Object.values(liveRuns).find((run) => run.pending);
function reportFor(which) {
  const run = mode === "recorded" ? recordings[which] : liveRuns[which];
  return mode === "recorded" ||
    run?.scope.from_time.slice(0, 10) === $("#report-date").value
    ? run
    : null;
}
const recordings = {};
let method = "transactions";
let busy = false,
  storageBlocked = false,
  mode = "recorded";
let ledgerRows, ledgerLength;
const short = (v) => `${v.slice(0, 8)}…${v.slice(-5)}`;
const DUNE_CHANGELOG_URL =
  "https://docs.dune.com/docs/changelog#machine-payments-protocol-mpp";
const DUNE_PRICING_URL = "https://docs.dune.com/learning/how-tos/credit-system";
const ALLIUM_DOCS_URL = "https://docs.allium.so/api/developer/machine-payments";
const staticStatus = {
  dune: {
    value: "N/A",
    mark: "†",
    label: [{ sup: "†" }, " ", { bold: "Dune" }, ":"],
    note: [
      "pay-per-query for agents (MPP, launched Mar 2026) was removed from the Dune API in Dec 2026 (",
      { text: "changelog", href: DUNE_CHANGELOG_URL },
      "). Agent access now needs a Dune account or API key on a paid plan, from $75/month (",
      { text: "pricing", href: DUNE_PRICING_URL },
      "). Status as of 2 Dec 2026.",
    ],
  },
  allium: {
    value: "N/A",
    mark: "††",
    label: [{ sup: "††" }, " ", { bold: "Allium" }, ":"],
    note: [
      "its ",
      { text: "docs", href: ALLIUM_DOCS_URL },
      " still describe agent pay-per-call over x402 and MPP, but on 2 Dec 2026 every request to its agent host (agents.allium.so) redirected instead of returning a payment request, so the demo couldn't complete a paid call; we'll re-test.",
    ],
  },
};
function appendLinkedText(parent, tag, parts, className) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  for (const part of parts) {
    if (typeof part === "string") element.append(part);
    else if (part.sup) {
      const mark = document.createElement("sup");
      mark.textContent = part.sup;
      element.append(mark);
    } else if (part.bold) {
      const strong = document.createElement("strong");
      strong.textContent = part.bold;
      element.append(strong);
    } else {
      const a = document.createElement("a");
      a.href = part.href;
      a.textContent = part.text;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      element.append(a);
    }
  }
  parent.append(element);
  return element;
}
function fillStaticStatusNotes(parent) {
  parent.replaceChildren();
  for (const status of Object.values(staticStatus)) {
    appendLinkedText(parent, "span", status.label, "note-label");
    appendLinkedText(parent, "span", status.note, "note-text");
  }
}
function fillMarkedStatus(element, status) {
  element.replaceChildren();
  element.append("N/A");
  const mark = document.createElement("sup");
  mark.textContent = status.mark;
  element.append(mark);
}
const elapsed = (v) =>
  Number.isFinite(v) ? `${(v / 1000).toFixed(2)} s` : "Unknown";
const money = (value) =>
  !value ||
  value === "—" ||
  value === "Unknown" ||
  value === "N/A" ||
  value.startsWith("N/A")
    ? value
    : value.startsWith("$")
      ? value
      : `$${value}`;
const yesterday = new Date(
  Date.parse(new Date().toISOString().slice(0, 10)) - 86400000,
)
  .toISOString()
  .slice(0, 10);
$("#report-date").max = yesterday;
$("#report-date").value = yesterday;
function text(parent, tag, value, className) {
  const element = document.createElement(tag);
  element.textContent = value;
  if (className) element.className = className;
  parent.append(element);
  return element;
}
function validDate() {
  try {
    dayScope($("#report-date").value);
    return true;
  } catch {
    return false;
  }
}
function phaseCost(p, phase) {
  if (!p) return "—";
  const payments = p.payments.filter((v) => v.phase === phase);
  if (!payments.length && p.status !== "done") return "—";
  const c = evidenceCosts(payments, phase);
  return decimal(c.amount) + (c.confirmed ? "" : " (unconfirmed)");
}
function phaseTime(p, phase) {
  return p && (p.status === "done" || p.events.some((v) => v.phase === phase))
    ? elapsed(phaseDuration(p, phase))
    : "—";
}
async function api(path, body) {
  let response;
  try {
    response = await fetch(path, {
      cache: "no-store",
      ...(body
        ? {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          }
        : {}),
    });
  } catch {
    throw new Error("No response to the request.");
  }
  const value = await response.json();
  if (!response.ok) {
    const error = new Error(value.error ?? "The request could not finish.");
    if (typeof value.ref === "string" && /^[a-f0-9-]{36}$/.test(value.ref))
      error.ref = value.ref;
    if (typeof value.code === "string") error.code = value.code;
    throw error;
  }
  return value;
}
async function persist(run) {
  await journal.save(run);
  liveRuns[run.method] = run;
}
function renderLedger() {
  const name = $("#ledger-provider").value;
  const p = current?.providers[name];
  const rows = p?.rows ?? [];
  if (
    !$("#ledger").open ||
    (ledgerRows === rows && ledgerLength === rows.length)
  )
    return;
  ledgerRows = rows;
  ledgerLength = rows.length;
  const totals = method === "totals";
  $("#ledger-caption").textContent = totals
    ? `${name === "testril" ? "Testril" : "Nansen"}: ${rows.length} counterparties. USDC only.`
    : `${name === "testril" ? "Testril" : "Nansen"}: ${rows.length} transfers${p?.status === "done" ? " · complete ledger" : " received so far"}. Repeated transfers are preserved.`;
  const head = document.createElement("tr");
  for (const label of totals
    ? ["Other address", "Transfers", "USDC received", "USDC sent"]
    : ["Transaction", "Direction", "Other address", "USDC"])
    text(head, "th", label);
  $("#ledger-head").replaceChildren(head);
  const fragment = document.createDocumentFragment();
  for (const r of rows) {
    const tr = document.createElement("tr");
    if (totals) {
      const a = text(text(tr, "td", ""), "a", short(r.address));
      a.href = `https://etherscan.io/address/${r.address}`;
      a.target = "_blank";
      a.rel = "noreferrer";
      text(tr, "td", r.transfers);
      text(tr, "td", r.incoming === null ? "Unavailable" : decimal(r.incoming));
      text(tr, "td", r.outgoing === null ? "Unavailable" : decimal(r.outgoing));
      fragment.append(tr);
      continue;
    }
    const a = text(text(tr, "td", ""), "a", short(r.tx));
    a.href = `https://etherscan.io/tx/${r.tx}#eventlog`;
    a.target = "_blank";
    a.rel = "noreferrer";
    const incoming = r.to === current.scope.wallet;
    text(
      tr,
      "td",
      r.from === r.to ? "Self-transfer" : incoming ? "Incoming" : "Outgoing",
    );
    text(tr, "td", short(incoming ? r.from : r.to), "address");
    const [whole, fraction] = decimal(r.value).split(".");
    text(
      tr,
      "td",
      `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${fraction}`,
    );
    fragment.append(tr);
  }
  $("#transfers").replaceChildren(fragment);
}
const providerNames = ["Testril", "Nansen"];
for (const panel of document.querySelectorAll(".metrics")) {
  for (const [name, label] of [
    ["cost", "Read-only cost"],
    ["time", "Time"],
  ]) {
    const metric = $("#comparison-metric").content.cloneNode(true);
    metric.querySelector(".metric").dataset.metric = name;
    metric.querySelector("h3").textContent = label;
    panel.append(metric);
  }
  panel.append($("#read-write-cost").content.cloneNode(true));
}

function renderMetric(metric, values, amounts, relatives) {
  const comparable = amounts?.slice(0, 2);
  const showBars =
    comparable?.length === 2 &&
    comparable.every((amount) => Number.isFinite(amount) && amount >= 0);
  const maximum = showBars ? Math.max(...comparable) : 0;
  for (const [index, row] of [
    ...metric.querySelectorAll("[data-provider]"),
  ].entries()) {
    const status = staticStatus[row.dataset.provider];
    const strong = row.querySelector("strong");
    const relative = row.querySelector(".relative");
    const unavailable = row.querySelector(".unavailable");
    if (status) {
      strong.replaceChildren();
      fillMarkedStatus(unavailable, status);
      relative.replaceChildren();
    } else {
      strong.textContent = values[index];
      unavailable.replaceChildren();
      relative.textContent = relatives[index] ?? "";
    }
    const track = row.querySelector(".bar-track");
    const canBar = showBars && index < 2 && Number.isFinite(comparable[index]);
    track.classList.toggle("is-unused", !canBar);
    const share = canBar && maximum > 0 ? comparable[index] / maximum : 0;
    track.firstElementChild.style.width = share
      ? `max(2px, ${share * 100}%)`
      : "0";
  }
}

function renderSummary(which) {
  const run = reportFor(which);
  const prefix = which === "totals" ? "totals-" : "";
  const panel = $(
    which === "totals" ? "#totals-comparison" : "#transfers-comparison",
  );
  const providers = [run?.providers.testril, run?.providers.nansen];
  for (const [index, status] of [
    ...panel.parentElement.querySelectorAll(".status"),
  ].entries()) {
    const p = providers[index];
    const label = !p
      ? mode === "recorded"
        ? "Not recorded"
        : ""
      : ({
          done: mode === "live" ? "Complete" : "",
          waiting: "Waiting",
          approval: "Awaiting approval",
          stopped: "Stopped",
          running: stageText[p.stage] ?? "Running",
        }[p.status] ?? p.status);
    status.textContent = label
      ? `${providerNames[index]} · ${label}${p && p.status !== "done" && (p.events.length || p.payments.length) ? " · Figures so far" : ""}`
      : "";
  }
  const [t, n] = providers;
  const complete = t?.status === "done" && n?.status === "done";
  const comparison = complete
    ? which === "totals"
      ? compareCounterparties(t.rows, n.rows)
      : compare(t.rows, n.rows)
    : null;
  const matches = comparison?.matches;
  $(`#${prefix}summary-agreement`).textContent = complete
    ? matches
      ? which === "totals" && comparison.amountsMatch === null
        ? "Counts match · amounts unavailable"
        : ""
      : "Answers differ"
    : "";
  const costs = providers.map((provider) => phaseCost(provider, "query"));
  const { readOnly, readWrite, preparation } = comparisonCosts(run);
  const chargeAmounts = readOnly?.map(Number);
  renderMetric(
    panel.querySelector('[data-metric="cost"]'),
    [
      ...costs.map((cost) => (cost === "—" ? cost : `$${cost}`)),
      staticStatus.dune.value,
      staticStatus.allium.value,
    ],
    chargeAmounts,
    [
      "",
      chargeAmounts ? vsTestrilCost(chargeAmounts[1], chargeAmounts[0]) : "",
      "",
      "",
    ],
  );
  const writeMetric = panel.querySelector('[data-metric="read-write"]');
  for (const [index, value] of [
    ...writeMetric.querySelectorAll("strong"),
  ].entries())
    value.textContent = readWrite ? money(decimal(readWrite[index])) : "—";
  writeMetric.querySelector(".relative").textContent = readWrite
    ? vsTestrilCost(Number(readWrite[1]), Number(readWrite[0]))
    : "";
  writeMetric.querySelector(".preparation-context").textContent = readWrite
    ? preparation.paidEarlier
      ? "Includes Testril preparation paid earlier."
      : "Includes Testril preparation paid in this run."
    : readOnly && !preparation
      ? "Unavailable · Earlier preparation cost unknown."
      : "";
  const times = complete
    ? providers.map((provider) => phaseDuration(provider, "query"))
    : null;
  renderMetric(
    panel.querySelector('[data-metric="time"]'),
    [
      ...providers.map((provider) => phaseTime(provider, "query")),
      staticStatus.dune.value,
      staticStatus.allium.value,
    ],
    times,
    ["", times ? vsTestrilTime(times[1], times[0]) : "", "", ""],
  );
}
function renderPlaceholders() {
  for (const [name, status] of Object.entries(staticStatus)) {
    for (const phase of ["preparation", "query", "provenance"]) {
      fillMarkedStatus($(`#${name}-${phase}-cost`), status);
      fillMarkedStatus($(`#${name}-${phase}-time`), status);
    }
  }
}
function render() {
  current = reportFor(method);
  renderPlaceholders();
  fillStaticStatusNotes($("#provider-footnotes"));
  for (const which of ["transactions", "totals"]) renderSummary(which);
  const counts = ["testril", "nansen"].map((name) => {
    const p = current?.providers[name];
    return p && (p.rows.length || p.status === "done")
      ? transferCount(p.rows, method)
      : null;
  });
  const [testrilCount, nansenCount] = counts;
  $("#transfer-count").textContent =
    testrilCount !== null &&
    nansenCount !== null &&
    testrilCount !== nansenCount
      ? `Testril ${testrilCount} · Nansen ${nansenCount}`
      : (testrilCount ?? nansenCount ?? "—");
  for (const name of ["testril", "nansen"]) {
    const p = current?.providers[name];
    for (const phase of name === "testril"
      ? ["preparation", "query", "provenance"]
      : ["query"]) {
      $(`#${name}-${phase}-cost`).textContent = money(phaseCost(p, phase));
      $(`#${name}-${phase}-time`).textContent = phaseTime(p, phase);
    }
  }
  const t = current?.providers.testril,
    n = current?.providers.nansen;
  const complete = t?.status === "done" && n?.status === "done";
  const comparison = complete
    ? method === "totals"
      ? compareCounterparties(t.rows, n.rows)
      : compare(t.rows, n.rows)
    : null;
  const matches = comparison?.matches;
  $("#agreement").textContent = complete
    ? matches
      ? method === "totals" && comparison.amountsMatch === null
        ? "Counts match for each counterparty. Nansen omitted some USDC amounts."
        : ""
      : method === "totals"
        ? "Daily totals differ."
        : "Transfers differ."
    : !current && mode === "recorded"
      ? "No recording for this method."
      : "Awaiting both results.";
  const prep = preparationCharge(current);
  if (t && (!prep || prep.paidEarlier)) {
    $("#testril-preparation-cost").textContent =
      t.status !== "done"
        ? "—"
        : prep?.paidEarlier
          ? money(decimal(prep.amount))
          : "Unknown";
    $("#testril-preparation-time").textContent =
      t.status === "done" ? "Unknown" : "—";
  }
  $("#preparation-note").textContent =
    !t || t.status !== "done"
      ? ""
      : prep && !prep.paidEarlier
        ? "Preparation purchased in this run. Time includes setup and coverage checks."
        : `Reused prepared data at no new charge. Setup and coverage checks: ${elapsed(t.timing.preparation)}. ${prep?.paidEarlier ? "The listed preparation cost was paid earlier. Its duration is unknown." : "Earlier preparation costs and time are unknown."}`;
  const evidence = $("#payment-evidence");
  evidence.replaceChildren();
  if (Number.isFinite(current?.scopeResolutionMs))
    text(
      evidence,
      "p",
      `Shared day lookup: ${elapsed(current.scopeResolutionMs)} · no payment, timed separately.`,
    );
  for (const name of ["testril", "nansen"]) {
    const p = current?.providers[name];
    if (!p) continue;
    text(
      evidence,
      "p",
      `${name === "testril" ? "Testril" : "Nansen"}: ${elapsed(p.timing.total)} total · ${p.payments.length} ${p.payments.length === 1 ? "payment" : "payments"}.`,
    );
    for (const payment of p.payments) {
      text(
        evidence,
        "p",
        `${payment.action}: ${decimal(payment.amount)} USDC · ${payment.confirmed ? "provider-confirmed" : "unconfirmed"}${payment.via ? " · paid from the temporary key" : ""}`,
      );
      if (BigInt(payment.depositAmount))
        text(
          evidence,
          "p",
          `Escrow deposit: ${decimal(payment.depositAmount)} USDC, separate from fees.`,
        );
      if (payment.receipt?.transaction) {
        const a = text(
          evidence,
          "a",
          `Base transaction ${short(payment.receipt.transaction)} ↗`,
        );
        a.href = `https://basescan.org/tx/${payment.receipt.transaction}`;
        a.target = "_blank";
        a.rel = "noreferrer";
      }
    }
  }
  const report =
    current?.scope ??
    (mode === "recorded" ? recordings.transactions?.scope : null);
  $("#recorded-scope").hidden = mode !== "recorded" || !report;
  $("#report-window").textContent = report
    ? `Day: ${report.from_time.slice(0, 10)}`
    : "";
  const archivedHour =
    mode === "live" &&
    report &&
    report.from_time.slice(0, 10) === report.to_time.slice(0, 10);
  $("#archived-window").hidden = !archivedHour;
  $("#archived-window").textContent = archivedHour
    ? `${report.from_time.slice(0, 10)} · ${report.from_time.slice(11, 16)}–${report.to_time.slice(11, 16)} UTC`
    : "";
  $("#download").disabled = !current;
  for (const button of document.querySelectorAll("[data-run-method]")) {
    button.hidden = mode !== "live";
    button.disabled =
      busy || storageBlocked || !payer || !validDate() || Boolean(pendingRun());
  }
  $("#connect").disabled = busy;
  $("#connect").textContent = payer ? "Disconnect wallet" : "Connect wallet";
  $("#comparison-method").value = method;
  $("#comparison-method").disabled = busy || Boolean(pendingRun());
  $("#ledger-title").textContent =
    method === "totals" ? "Counterparty totals" : "Transfer ledger";
  $("#report-date").disabled = busy || Boolean(pendingRun());
  $("#live-controls").hidden = mode !== "live";
  $("#recovery").hidden = !pendingRun();
  $("#run-panel").setAttribute(
    "aria-labelledby",
    mode === "recorded" ? "recorded" : "live",
  );
  for (const name of ["recorded", "live"]) {
    const tab = $(`#${name}`);
    const selected = mode === name;
    tab.disabled = busy;
    tab.setAttribute("aria-selected", String(selected));
    tab.tabIndex = selected ? 0 : -1;
  }
  renderLedger();
}
function clearLedger() {
  $("#ledger").open = false;
  ledgerRows = undefined;
  $("#transfers").replaceChildren();
}
async function loadRecording() {
  recordings.transactions = await api("recordings/day-2026-12-16.json");
  recordings.totals = await api("recordings/totals-2026-12-16.json").catch(
    () => null,
  );
  selectMode(mode);
}
function selectMode(next) {
  mode = next;
  current = reportFor(method);
  clearLedger();
  $("#notice").textContent = storageBlocked
    ? "Saved runs are unreadable. Live purchases are blocked."
    : next === "live"
      ? (pendingRun()?.error ?? current?.error ?? "")
      : "";
  render();
}
function approve(quote) {
  $("#payment-summary").textContent =
    `${quote.provider === "testril" ? "Testril" : "Nansen"}: ${{ read: method === "totals" ? "retrieve daily totals" : "retrieve transfers", materialize: "prepare this day", provenance: "retrieve source evidence", "source-provenance": "retrieve transfer-source evidence", transactions: "retrieve one transaction page", counterparties: "retrieve one daily-totals page" }[quote.action]} · ${decimal(quote.amount)} USDC service charge.`;
  $("#payment-recipient").textContent = `Recipient: ${quote.payTo}`;
  $("#deposit-note").textContent = BigInt(quote.deposit)
    ? `New escrow deposit: ${decimal(quote.deposit)} USDC. The service charge comes from the channel balance.`
    : "No new escrow deposit.";
  return confirmDialog(quote.provider === "nansen");
}
function confirmDialog(warn, labels = ["Cancel run", "Approve and sign"]) {
  const dialog = $("#payment-dialog");
  $("#payment-warning").hidden = !warn;
  $('#payment-dialog [value="cancel"]').textContent = labels[0];
  $('#payment-dialog [value="approve"]').textContent = labels[1];
  dialog.returnValue = "cancel";
  return new Promise((done) => {
    dialog.addEventListener(
      "close",
      () => done(dialog.returnValue === "approve"),
      { once: true },
    );
    dialog.showModal();
  });
}
// The temporary key that pays Nansen's pages after one funding approval.
let stored = null;
function runSession() {
  stored = loadSession();
  if (stored && stored.owner.toLowerCase() !== payer.toLowerCase())
    throw new Error(
      `Reconnect ${short(stored.owner)} to return unspent USDC from an earlier run first.`,
    );
  stored ??= newSession(payer);
  return batchedPayments({
    wallet,
    saved: stored,
    remember: saveSession,
    confirmFunding: ({ budget, top, calls }) => {
      $("#payment-summary").textContent =
        `Nansen: retrieve up to ${calls} pages · up to ${decimal(budget.toString())} USDC in service charges.`;
      $("#payment-recipient").textContent =
        `One wallet approval moves ${decimal(top.toString())} USDC to a temporary key kept in this browser. It signs each page, so your wallet is not asked again. Unspent USDC can be returned afterwards. Network fee applies.`;
      $("#deposit-note").textContent =
        "Approve pages separately to sign each one in your wallet instead.";
      return confirmDialog(false, [
        "Approve pages separately",
        "Fund and continue",
      ]);
    },
  });
}
// Nansen settles its pages a few seconds after a run ends, so a balance read
// right then can still include USDC that has already been spent. Recheck.
// Rechecks run without a click: they keep the last shown state until a balance
// is read, and never ask the wallet to switch networks.
let unspentTimer;
async function showUnspent(rechecks = [3000, 6000, 12000], background = false) {
  clearTimeout(unspentTimer);
  const box = $("#session-return");
  if (!background) box.hidden = true;
  const saved = loadSession();
  if (!saved || !payer || saved.owner.toLowerCase() !== payer.toLowerCase()) {
    box.hidden = true;
    return;
  }
  try {
    if (!background) await ensureBase(wallet);
    else if ((await wallet.request({ method: "eth_chainId" })) !== "0x2105")
      throw new Error("Not on Base.");
    const left = await usdcBalance(wallet, saved.address);
    if (left === 0n) {
      box.hidden = true;
      return forgetSession();
    }
    $("#session-note").textContent =
      `${decimal(left.toString())} USDC is left in this browser's temporary payment key.`;
    box.hidden = false;
  } catch {
    /* Ignore: the next recheck, run or connection checks again. */
  }
  if (rechecks.length && (background || !box.hidden))
    unspentTimer = setTimeout(
      () => !busy && showUnspent(rechecks.slice(1), true),
      rechecks[0],
    );
}
function announceReturn(message, hash) {
  const notice = $("#notice");
  notice.textContent = message;
  if (!hash) return;
  notice.append(" ");
  const a = text(notice, "a", "View on Basescan ↗");
  a.href = `https://basescan.org/tx/${hash}`;
  a.target = "_blank";
  a.rel = "noreferrer";
}
$("#return-session").addEventListener("click", async () => {
  const saved = loadSession();
  if (!saved || busy) return;
  busy = true;
  render();
  try {
    const { value, hash } = await sweep(wallet, saved);
    if (hash)
      announceReturn(`${decimal(value)} USDC returned to your wallet.`, hash);
    else announceReturn("Nothing is left in the temporary key.");
  } catch (error) {
    announceReturn(
      error.pending
        ? "Return sent but not confirmed yet. Check Basescan, then try again."
        : error.hash
          ? "The return transaction failed."
          : "Could not return the USDC. Try again; the temporary key is still saved in this browser.",
      error.hash,
    );
  } finally {
    busy = false;
    render();
    await showUnspent([]);
  }
});
function onAccounts(accounts) {
  if (!busy && payer && accounts[0]?.toLowerCase() !== payer.toLowerCase())
    disconnect("Wallet account changed. Connect again.");
}
function disconnect(message) {
  wallet?.removeListener?.("accountsChanged", onAccounts);
  payer = null;
  wallet = null;
  $("#session-return").hidden = true;
  current = reportFor(method);
  clearLedger();
  $("#notice").textContent = message;
  render();
}
$("#connect").addEventListener("click", async () => {
  if (payer) {
    if (busy) return;
    // Best effort: MetaMask can forget this site's account permission.
    try {
      await wallet.request({
        method: "wallet_revokePermissions",
        params: [{ eth_accounts: {} }],
      });
    } catch {
      /* Other wallets have no such method. */
    }
    disconnect("Wallet disconnected.");
    return;
  }
  try {
    wallet = window.ethereum;
    if (!wallet)
      throw new Error("Install an Ethereum wallet extension to run this demo.");
    [payer] = await wallet.request({ method: "eth_requestAccounts" });
    if (!/^0x[0-9a-f]{40}$/i.test(payer))
      throw new Error("The wallet did not supply an address.");
    $("#notice").textContent = `Paying wallet: ${short(payer)}`;
    wallet.removeListener?.("accountsChanged", onAccounts);
    wallet.on?.("accountsChanged", onAccounts);
    render();
    await showUnspent();
  } catch {
    payer = null;
    $("#notice").textContent = wallet
      ? "Wallet connection failed or was declined."
      : "Install an Ethereum wallet extension to run this demo.";
  }
  render();
});
for (const button of document.querySelectorAll("[data-run-method]"))
  button.addEventListener("click", async () => {
    if (busy || storageBlocked || !payer || !validDate() || pendingRun())
      return;
    let session;
    try {
      session = runSession();
    } catch (error) {
      $("#notice").textContent = error.message;
      return;
    }
    method = button.dataset.runMethod;
    busy = true;
    $("#notice").textContent = "Starting run…";
    clearLedger();
    render();
    try {
      current = await runComparison({
        window: $("#report-date").value,
        method,
        payer,
        session,
        request: api,
        approve,
        sign: (q) =>
          signPayment(wallet, payer, q.challenge, q.accepted, q.plan),
        persist,
        onChange: (run) => {
          liveRuns[run.method] = run;
          current = run;
          $("#notice").textContent =
            run.error ??
            (run.status === "done" ? "Run complete." : "Run in progress…");
          render();
        },
      });
    } finally {
      busy = false;
      render();
      await showUnspent();
    }
  });
$("#recorded").addEventListener("click", () => selectMode("recorded"));
$("#live").addEventListener("click", () => selectMode("live"));
$("#comparison-method").addEventListener("change", () => {
  method = $("#comparison-method").value;
  selectMode(mode);
});
$(".tabs").addEventListener("keydown", (event) => {
  if (!busy && ["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) {
    event.preventDefault();
    const next =
      event.key === "Home"
        ? "recorded"
        : event.key === "End"
          ? "live"
          : mode === "recorded"
            ? "live"
            : "recorded";
    selectMode(next);
    $(`#${next}`).focus();
  }
});
$("#report-date").addEventListener("change", () => {
  current = null;
  clearLedger();
  $("#notice").textContent = validDate() ? "" : "Choose a completed UTC day.";
  render();
});
$("#ledger").addEventListener("toggle", renderLedger);
$("#ledger-provider").addEventListener("change", renderLedger);
$("#check-status").addEventListener("click", async () => {
  if (!pendingRun()) return;
  const savedLive = structuredClone(pendingRun());
  try {
    const state = await api(`api/runs/${savedLive.id}`);
    if (!state.pending) {
      for (const p of Object.values(savedLive.providers).flatMap(
        (p) => p.payments,
      )) {
        const op = state.operations.find((o) => o.id === p.id);
        if (op) {
          p.confirmed = op.confirmed;
          p.receipt = op.receipt;
        }
      }
      savedLive.pending = null;
      savedLive.status = "stopped";
      await persist(savedLive);
      $("#notice").textContent =
        "Completed payment record found. Download this attempt before starting another run. The data request was not repeated.";
    } else
      $("#notice").textContent =
        "Payment outcome unknown. Save this attempt and check wallet or provider evidence. Payments never retry automatically.";
  } catch {
    $("#notice").textContent =
      "Could not check payment status. New purchases remain blocked.";
  }
  render();
});
function downloadRun(value) {
  const blob = new Blob([JSON.stringify(value, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob),
    a = document.createElement("a");
  a.href = url;
  a.download = `pool-flows-${value.method ?? "transactions"}-${value.scope.window ?? value.scope.hour}-${value.status === "done" ? "run" : "attempt"}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
$("#download").addEventListener("click", () => downloadRun(current));
$("#download-pending").addEventListener("click", () =>
  downloadRun(pendingRun()),
);
$("#discard-pending").addEventListener("click", async () => {
  const run = pendingRun();
  if (
    !run ||
    !confirm(
      "Check your wallet and a Base block explorer first: if this attempt's payment left your wallet, discarding it does not recover it. Discard this attempt and allow a new run?",
    )
  )
    return;
  try {
    await persist(discardPending(run));
    $("#notice").textContent =
      "Attempt discarded. Download it first if you want to keep the record. You can start a new run.";
  } catch {
    $("#notice").textContent =
      "Could not discard the attempt. New purchases remain blocked.";
  }
  render();
});
async function restoreRuns() {
  try {
    journal = await openRunJournal();
    const runs = await journal.load();
    const legacy = localStorage.getItem(journalKey);
    const oldRun = legacy ? JSON.parse(legacy) : null;
    if (oldRun) {
      const stored = runs.find(
        (run) => run.method === (oldRun.method ?? "transactions"),
      );
      if (stored && stored.id !== oldRun.id)
        throw new Error("Conflicting saved runs");
      if (!stored) runs.push(oldRun);
    }
    for (const run of runs) {
      if (
        run?.schemaVersion !== 1 ||
        run.kind !== "live" ||
        !["testril", "nansen"].every(
          (name) =>
            Array.isArray(run.providers?.[name]?.rows) &&
            Array.isArray(run.providers[name].payments) &&
            run.providers[name].timing,
        )
      )
        throw new Error("Invalid saved run");
      run.method ??= "transactions";
      scope(run.scope.window ?? run.scope.hour, run.method);
      // Only completed runs come back on a fresh visit. Failed, cancelled,
      // interrupted or unresolved runs from an earlier visit are not shown.
      if (run.status === "done" && !run.pending) liveRuns[run.method] = run;
    }
    await journal.forgetUnfinished();
    if (legacy) {
      const migrated = runs.find(
        (run) => run.method === (oldRun.method ?? "transactions"),
      );
      if (migrated.status === "done" && !migrated.pending)
        await journal.save(migrated);
      localStorage.removeItem(journalKey);
    }
    storageBlocked = false;
    const pending = pendingRun();
    if (pending) {
      mode = "live";
      method = pending.method;
    }
    const latest =
      pending ??
      Object.values(liveRuns).sort((a, b) =>
        b.createdAt.localeCompare(a.createdAt),
      )[0];
    if (latest) $("#report-date").value = latest.scope.from_time.slice(0, 10);
  } catch {
    storageBlocked = true;
  }
}
storageBlocked = true;
selectMode(mode);
restoreRuns().then(() => {
  selectMode(mode);
});
loadRecording().catch(() => {
  $("#notice").textContent =
    "Could not load the recording. No purchases were made.";
});
