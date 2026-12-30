import { newPress, runPress } from "../src/press.mjs";
import { readRecording } from "../src/recording.mjs";
import { alternatives, asOf, sources } from "./costs.js";
import { dispersalWallets } from "../src/dispersal.mjs";
import { connectTestril } from "../src/testril.mjs";
import { connectWallet, runIdentity } from "../src/wallet.mjs";
import { element, link } from "./dom.js";
import { drawFlow } from "./flow.js";
import { flowModel } from "./flow-model.js";
import { drawStack } from "./flow-stack.js";
import { initTimeline } from "./timeline-chart.js";
import {
  discardAttempt,
  runLock,
  savedStatus,
  saveIntent,
} from "./run-journal.js";

const demo = "bybit-hack-trail";
const stackBelow = 640;

const state = { view: null, selected: null, drawn: "" };
const flowBox = document.querySelector("#flow");
const selectionBox = document.querySelector("#selection");
const timeline = initTimeline(
  document.querySelector("#timeline-chart"),
  document.querySelector(".view-tabs"),
  document.querySelector("#readout"),
);

function select(id) {
  state.selected = id;
  for (const node of flowBox.querySelectorAll("[data-id]"))
    node.classList.toggle("selected", node.dataset.id === id);
  const { title, lines, sources: cited } = flowModel(state.view).details[id];
  const sourceLine = element("span", "Sources: ");
  cited.forEach((source, index) => {
    if (index) sourceLine.append(" · ");
    sourceLine.append(link(source));
  });
  selectionBox.replaceChildren(
    element("strong", title),
    ...lines.map((line) => element("span", line)),
    sourceLine,
  );
  selectionBox.hidden = false;
}

// Wide screens get the diagram to scale; narrow ones get the same stages
// stacked, each bar as wide as its share of the theft.
function drawFlowBox() {
  const width = flowBox.clientWidth;
  if (!state.view || !width) return;
  const stacked = width < stackBelow;
  const key = `${stacked}:${width}`;
  if (key === state.drawn) return;
  state.drawn = key;
  const model = flowModel(state.view);
  const draw = stacked ? drawStack : drawFlow;
  flowBox.replaceChildren(draw(model, state.view, select));
  if (state.selected) select(state.selected);
}
new ResizeObserver(drawFlowBox).observe(flowBox);

function showRun(view) {
  if (state.view !== view) {
    state.view = view;
    state.selected = null;
    state.drawn = "";
    selectionBox.hidden = true;
    timeline.show(view);
  }
  drawFlowBox();
}

function drawAddresses(view) {
  document.querySelector("#wallets").replaceChildren(
    ...[
      ...view.wallets,
      { ...view.sweeper, sources: [view.sweeper.source] },
    ].map((wallet) => {
      const row = element("tr");
      const links = element("td");
      wallet.sources.forEach((source, index) => {
        if (index) links.append(" · ");
        links.append(link(source));
      });
      row.append(
        element("td", wallet.label),
        element("td", wallet.address),
        links,
      );
      return row;
    }),
  );
  document.querySelector("#dispersal-sources").replaceChildren(
    ...dispersalWallets.map((address, index) => {
      const item = link({
        label: String(index + 1),
        url: `https://etherscan.io/address/${address}`,
      });
      item.title = address;
      item.className = "address-link";
      return item;
    }),
  );
  document.querySelector("#token-sources").replaceChildren(
    ...view.tokens.map((token) => {
      const item = element("li", `${token.symbol} ${token.address} · `);
      item.append(link(token.source));
      return item;
    }),
  );
}

function render(report) {
  document.querySelector("#report").hidden = false;
  const warning = document.querySelector("#check-warning");
  warning.hidden = report.checks.ok;
  warning.textContent = report.checks.ok
    ? ""
    : `Cross-check failed: ${report.checks.error} Do not rely on these figures.`;
  document
    .querySelector("#answer")
    .replaceChildren(...report.view.answer.map((line) => element("p", line)));
  drawAddresses(report.view);
  showRun(report.view);
  document.querySelector("#checks-summary").textContent = report.checks.ok
    ? `✓ Cross-check passed (${report.checks.passed.length})`
    : "✗ Cross-check failed";
  document
    .querySelector("#checks")
    .replaceChildren(
      ...(report.checks.ok
        ? report.checks.passed.map((text) => element("li", `✓ ${text}`))
        : [element("li", `✗ ${report.checks.error}`, "failed")]),
    );
}

const exactUsd = (atoms) => {
  const value = BigInt(atoms);
  return (
    "$" +
    value / 1000000n +
    "." +
    (value % 1000000n).toString().padStart(6, "0")
  );
};

const usd = (atoms) => {
  const value = Number(atoms) / 1e6;
  if (value > 0 && value < 0.01) {
    const text = value.toFixed(6).replace(/0+$/, "").replace(/\.$/, "");
    return `$${text}`;
  }
  return `$${value.toFixed(2)}`;
};

function showCosts(testrilFees) {
  const rows = [
    [
      "Testril",
      testrilFees,
      "Minutes, three MCP query types",
      "Pay-per-query in USDC; no API key or account",
    ],
    ...alternatives,
  ];
  const body = document.querySelector("#cost-rows");
  body.replaceChildren();
  for (const [approach, fees, effort, catchText] of rows) {
    const row = body.insertRow();
    const label = document.createElement("th");
    label.scope = "row";
    label.textContent = approach;
    row.append(label);
    for (const text of [fees, effort, catchText])
      row.insertCell().textContent = text;
  }
}
for (const [label, url, note] of sources) {
  const item = document.createElement("li");
  const link = document.createElement("a");
  link.href = url;
  link.textContent = label;
  item.append(link, ` · checked ${asOf}`);
  if (note) item.append(` (${note})`);
  document.querySelector("#source-links").append(item);
}

const button = document.querySelector("#fetch");
const discard = document.querySelector("#discard");
const status = document.querySelector("#fetch-status");
const evidence = document.querySelector("#payment-status");

const panel = document.querySelector("#run-panel");
const tabs = [...document.querySelectorAll(".tabs [role=tab]")];
const exportLink = document.querySelector("#run-export");
const recordingPath = exportLink.getAttribute("href");
let mode = "recorded";
let recording;
let recordingFailed = false;
let recordingIsFixture = false;
let liveRun;
let liveExport;
let recordedFee = "Unavailable";
let recordedFeeParts = "";

function selectMode(next) {
  mode = next;
  const live = mode === "live";
  const run = live ? liveRun : recording;
  panel.setAttribute("aria-labelledby", mode);
  for (const tab of tabs) {
    const selected = tab.id === mode;
    tab.setAttribute("aria-selected", String(selected));
    tab.tabIndex = selected ? 0 : -1;
  }
  document.querySelector("#live-controls").hidden = !live;
  // Fees show on Historical Run, and on a wallet run only once it has finished.
  const showFees = !live || Boolean(liveRun);
  for (const id of ["costs", "cost-sources"])
    document.getElementById(id).hidden = !showFees;
  if (showFees) showCosts(live ? usd(liveRun.spentAtoms) : recordedFee);
  document.getElementById("fee-parts").textContent = live
    ? ""
    : recordedFeeParts;
  document.querySelector("#recorded-error").hidden = live || !recordingFailed;
  document.querySelector("#pending-notice").hidden =
    live || recordingFailed || !recordingIsFixture;
  document
    .querySelector("#answer")
    .classList.toggle("placeholder", !live && recordingIsFixture);
  for (const id of ["report", "wallet-details", "check-details"])
    document.getElementById(id).hidden = !run;
  document.querySelector("#run-details").hidden =
    !run && (!live || !evidence.textContent);
  evidence.hidden = !live || !evidence.textContent;
  exportLink.hidden = !run;
  exportLink.href = live && liveExport ? liveExport : recordingPath;
  if (run) renderRun(run);
  else {
    document.querySelector("#run-metadata").textContent = "";
    document.querySelector("#fetch-binds").replaceChildren();
  }
}

for (const tab of tabs) tab.addEventListener("click", () => selectMode(tab.id));

document.querySelector(".tabs").addEventListener("keydown", (event) => {
  if (tabs[0].disabled) return;
  const destinations = {
    Home: "recorded",
    End: "live",
    ArrowLeft: mode === "recorded" ? "live" : "recorded",
    ArrowRight: mode === "recorded" ? "live" : "recorded",
  };
  if (!Object.hasOwn(destinations, event.key)) return;
  event.preventDefault();
  const next = destinations[event.key];
  selectMode(next);
  document.getElementById(next).focus();
});

function message(text = "") {
  status.textContent = text;
  status.hidden = !text;
}

function checkSaved() {
  const { pending, payments } = savedStatus();
  discard.hidden = !pending;
  button.disabled = Boolean(pending);
  const hasEvidence = Boolean(pending || payments.length);
  evidence.hidden = mode !== "live" || !hasEvidence;
  if (mode === "live")
    document.querySelector("#run-details").hidden = !liveRun && !hasEvidence;
  evidence.textContent = hasEvidence
    ? JSON.stringify({ pending, payments }, null, 2)
    : "";
  if (pending)
    message(
      "Payment status is unknown. Check your wallet before discarding this attempt.",
    );
  return !pending;
}

function renderRun(run) {
  render(run.report);
  document.querySelector("#run-metadata").textContent =
    run === liveRun ? "Live run" : "Historical run";
  document
    .querySelector("#fetch-binds")
    .replaceChildren(
      ...(run.binds ?? run.scope).map((bind) =>
        element(
          "li",
          `${bind.name} · ${bind.function_slug}` +
            (bind.step ? ` · ${bind.step}` : "") +
            (bind.pages > 1 ? ` · ${bind.pages} pages` : ""),
        ),
      ),
    );
}

async function runWithWallet() {
  if (!checkSaved()) return;
  if (!window.ethereum) {
    message("No browser wallet found.");
    return;
  }
  button.disabled = true;
  message("Waiting for your wallet…");
  const { binds, run } = newPress(Date.now());
  const payments = [];
  const remember = (pending, settled) => {
    saveIntent(pending, settled);
    if (settled) payments.push(settled);
  };
  await runPress({
    binds,
    run,
    connect: async () => {
      const wallet = await connectWallet(window.ethereum);
      message("Fetching the trail…");
      return connectTestril({
        url: new URL("mcp", location.href).href,
        wallet,
        ...runIdentity(),
        saveIntent: remember,
        name: demo,
      });
    },
  });
  message(run.error);
  if (run.state === "done") {
    liveRun = run;
    const seconds =
      (Date.parse(run.finishedAt) - Date.parse(run.startedAt)) / 1000;
    document.querySelector("#cost").hidden = false;
    document.querySelector("#cost").textContent =
      `Live run · ${usd(run.spentAtoms)} paid · ${seconds.toFixed(1)} s`;
    if (liveExport) URL.revokeObjectURL(liveExport);
    liveExport = URL.createObjectURL(
      new Blob([JSON.stringify({ ...run, payments }, null, 2)], {
        type: "application/json",
      }),
    );
    selectMode(mode);
  }
  checkSaved();
}

async function withLock(action) {
  try {
    if (!navigator.locks)
      throw new Error("This browser cannot safely save payment attempts.");
    await navigator.locks.request(
      runLock,
      { ifAvailable: true },
      async (lock) => {
        if (!lock) {
          message("A trail run is in another tab.");
          return;
        }
        if (mode !== "live") return;
        for (const tab of tabs) tab.disabled = true;
        try {
          await action();
        } finally {
          for (const tab of tabs) tab.disabled = false;
        }
      },
    );
  } catch {
    button.disabled = true;
    message("Payment state is unavailable. Run stopped.");
  }
}

button.addEventListener("click", () => withLock(runWithWallet));
discard.addEventListener("click", () =>
  withLock(() => {
    discardAttempt();
    message("Attempt discarded. You can start a new run.");
    checkSaved();
  }),
);

try {
  const response = await fetch("recordings/historical-run.json");
  if (!response.ok) throw new Error();
  const loaded = await response.json();
  const { fixture, spentAtoms, quotedAtoms, carriedAtoms, totalAtoms } =
    readRecording(loaded);
  recording = loaded;
  recordingIsFixture = fixture;
  recordedFee = usd(fixture ? quotedAtoms : totalAtoms);
  recordedFeeParts =
    BigInt(carriedAtoms ?? 0) > 0n
      ? `Testril fees: ${exactUsd(carriedAtoms)} to index + ${exactUsd(spentAtoms)} reads = ${exactUsd(totalAtoms)}. Token balances and transfers were indexed by earlier runs and are not counted.`
      : "";
} catch {
  recordingFailed = true;
}
try {
  selectMode(mode);
} catch {
  recording = undefined;
  recordingFailed = true;
  selectMode(mode);
}
try {
  checkSaved();
} catch (error) {
  message(error.message);
}
