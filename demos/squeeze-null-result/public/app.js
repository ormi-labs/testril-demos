import { WALLET_RUN_ENABLED, runPress } from "../src/press.mjs";
import { signals } from "../src/report.mjs";
import { connectTestril } from "../src/testril.mjs";
import { connectWallet, runIdentity } from "../src/wallet.mjs";
import {
  discardAttempt,
  runLock,
  savedStatus,
  saveIntent,
} from "./run-journal.js";

const $ = (id) => document.getElementById(id);
const tabs = [...document.querySelectorAll(".tabs button")];
const recordingPath = $("run-export").getAttribute("href");
const percent = (value) => `${(100 * value).toFixed(1)}%`;
const decimal = (value) => value.toFixed(2);
const multiple = (value) => `${decimal(value)}×`;
let mode = "recorded";
let recording;
let liveExport;

function svg(name, attributes, text) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", name);
  for (const [key, value] of Object.entries(attributes))
    node.setAttribute(key, value);
  if (text) node.textContent = text;
  return node;
}

function plot(label, a, b, format) {
  const figure = document.createElement("section");
  const title = document.createElement("h3");
  title.textContent = label;
  const chart = svg("svg", {
    viewBox: "0 0 144 62",
    role: "img",
    "aria-label": `${label}. L2 curator ${format(a)}. Matched naive ${format(b)}.`,
  });
  const max = Math.max(a, b);
  for (const [index, value] of [a, b].entries()) {
    const x = 25 + index * 57;
    const height = (35 * value) / max;
    chart.append(
      svg("rect", {
        x,
        y: 61 - height,
        width: 38,
        height,
        class: index ? "naive" : "curator",
      }),
      svg(
        "text",
        { x: x + 19, y: 56 - height, "text-anchor": "middle" },
        format(value),
      ),
    );
  }
  chart.append(svg("path", { d: "M 12 61 H 132", class: "axis" }));
  figure.append(title, chart);
  return figure;
}

function renderRecording() {
  const [curator, naive] = signals.map((signal) => recording.metrics[signal]);
  for (const [label, field, format] of [
    ["Precision", "precision", percent],
    ["Recall", "recall", percent],
    ["Lift", "lift", multiple],
    ["Control false fires / market-month", "controlRate", decimal],
  ])
    $("chart").append(plot(label, curator[field], naive[field], format));
  $("freeze-count").textContent =
    `${recording.summary[signals[0]].freezes} freezes`;
  $("failed-conditions").textContent =
    `Recall ${percent(curator.recall)} < 30% · Lift ${multiple(curator.lift / naive.lift)} matched (needs ≥1.5×) · Precision ${percent(curator.precision)} < ${percent(naive.precision)} · Control fires ${decimal(curator.controlRate)} > ${decimal(naive.controlRate)}`;
  $("recorded-note").textContent = recording.metadata.label;
  $("windows").textContent = recording.windows
    .map(({ id, label }) => `${id} ${label}`)
    .join(" · ");
  $("recorded-report").hidden = false;
}

function message(text = "") {
  $("fetch-status").textContent = text;
  $("fetch-status").hidden = !text;
}

function selectMode(next) {
  mode = next;
  const live = mode === "live";
  $("run-panel").setAttribute("aria-labelledby", mode);
  for (const tab of tabs) {
    tab.setAttribute("aria-selected", String(tab.id === mode));
    tab.tabIndex = tab.id === mode ? 0 : -1;
  }
  $("historical").hidden = live;
  $("live-controls").hidden = !live;
  $("run-export").hidden = live ? !liveExport : !recording;
  $("run-export").href = live && liveExport ? liveExport : recordingPath;
}

for (const tab of tabs) tab.addEventListener("click", () => selectMode(tab.id));
document.querySelector(".tabs").addEventListener("keydown", (event) => {
  if (tabs[0].disabled) return;
  const other = mode === "recorded" ? "live" : "recorded";
  const destinations = {
    Home: "recorded",
    End: "live",
    ArrowLeft: other,
    ArrowRight: other,
  };
  if (!Object.hasOwn(destinations, event.key)) return;
  event.preventDefault();
  selectMode(destinations[event.key]);
  $(mode).focus();
});

function checkSaved() {
  const { pending, payments } = savedStatus();
  $("discard").hidden = !pending;
  $("fetch").disabled = Boolean(pending);
  $("payment-status").hidden = !pending && !payments.length;
  $("payment-status").textContent = JSON.stringify(
    { pending, payments },
    null,
    2,
  );
  if (pending)
    message(
      "Payment status is unknown. Check your wallet before discarding this attempt.",
    );
  return !pending;
}

async function runWithWallet() {
  if (!checkSaved()) return;
  if (!window.ethereum) {
    message("No browser wallet found.");
    return;
  }
  $("fetch").disabled = true;
  message("Waiting for your wallet…");
  $("live-result").hidden = true;
  if (liveExport) URL.revokeObjectURL(liveExport);
  liveExport = undefined;
  selectMode(mode);
  const payments = [];
  const run = await runPress({
    connect: async () => {
      const wallet = await connectWallet(window.ethereum);
      message("Reading the five windows…");
      return connectTestril({
        url: new URL("mcp", location.href).href,
        wallet,
        ...runIdentity(),
        saveIntent(pending, settled) {
          saveIntent(pending, settled);
          if (settled) payments.push(settled);
        },
        name: "squeeze-null-result",
      });
    },
  });
  message(run.error);
  if (run.state === "done") {
    const verdict = run.report.usable
      ? "Usable leading signal."
      : "Curator retreat failed the registered conditions.";
    $("live-result").textContent =
      `${verdict} Matches recording: ${run.matches ? "yes" : "no"}.`;
    $("live-result").hidden = false;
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
    await navigator.locks.request(
      runLock,
      { ifAvailable: true },
      async (lock) => {
        if (!lock) {
          message("A run is open in another tab.");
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
    $("fetch").disabled = true;
    message("Payment state is unavailable. Run stopped.");
  }
}

if (WALLET_RUN_ENABLED) {
  $("availability").hidden = true;
  $("fetch").addEventListener("click", () => withLock(runWithWallet));
  $("discard").addEventListener("click", () =>
    withLock(() => {
      discardAttempt();
      message("Attempt discarded. You can start a new run.");
      checkSaved();
    }),
  );
  try {
    checkSaved();
  } catch (error) {
    message(error.message);
  }
}

try {
  const response = await fetch(recordingPath);
  if (!response.ok) throw new Error();
  recording = await response.json();
  renderRecording();
} catch {
  $("recorded-error").hidden = false;
}
selectMode(mode);
