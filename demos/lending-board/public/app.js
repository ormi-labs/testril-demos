import { bindsAt } from "../src/report.mjs";
import { newPress, runPress } from "../src/press.mjs";
import { connectTestril } from "../src/testril.mjs";
import { connectWallet, runIdentity } from "../src/wallet.mjs";
import {
  discardAttempt,
  runLock,
  savedStatus,
  saveIntent,
} from "./run-journal.js";

const demo = "lending-board";
const svgNs = "http://www.w3.org/2000/svg";

function svg(name, attributes = {}, text) {
  const node = document.createElementNS(svgNs, name);
  for (const [key, value] of Object.entries(attributes))
    node.setAttribute(key, value);
  if (text !== undefined) node.textContent = text;
  return node;
}

function element(name, text, className) {
  const node = document.createElement(name);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function metric(label, value) {
  const node = element("div");
  node.append(element("span", label, "label"), element("strong", value));
  return node;
}

const venueSeries = [
  ["aaveIdle", "Aave", "#bd9cff"],
  ["markets", "Morpho", "#67c1c2"],
  ["vaults", "MetaMorpho v1", "#daa15e"],
];

function timelineChart(days, width) {
  const height = width < 500 ? 276 : 232;
  const left = 48;
  const bottom = height - 30;
  const top = 49;
  const space = (width - left - 12) / days.length;
  const barWidth = space * 0.64;
  const max = Math.max(
    1,
    ...days.map((day) => venueSeries.reduce((sum, [key]) => sum + day[key], 0)),
  );
  const ceiling = Math.ceil(max / 1000) * 1000;
  const scale = (bottom - top) / ceiling;
  const chart = svg("svg", {
    viewBox: `0 0 ${width} ${height}`,
    role: "img",
    "aria-label": "Daily idle USDC across Aave, Morpho Blue and MetaMorpho v1",
  });
  chart.append(
    svg("text", { x: left, y: 16, class: "series-label" }, "Idle USDC"),
  );
  let legendX = left;
  for (const [, label, color] of venueSeries) {
    chart.append(
      svg("rect", { x: legendX, y: 26, width: 8, height: 8, fill: color }),
      svg("text", { x: legendX + 12, y: 34, class: "tick" }, label),
    );
    legendX += 18 + label.length * 6.5;
  }
  for (const value of [ceiling, ceiling / 2, 0]) {
    const y = bottom - value * scale;
    chart.append(
      svg(
        "text",
        { x: left - 6, y: y + 4, class: "tick end" },
        value ? `${value / 1000}B` : "0",
      ),
      svg("line", { x1: left, x2: width - 12, y1: y, y2: y, class: "axis" }),
    );
  }
  days.forEach((day, index) => {
    let y = bottom;
    const x = left + index * space + (space - barWidth) / 2;
    for (const [key, , color] of venueSeries) {
      const size = day[key] * scale;
      y -= size;
      chart.append(
        svg("rect", { x, y, width: barWidth, height: size, fill: color }),
      );
    }
    if (width >= 500 || index === 0 || index === days.length - 1)
      chart.append(
        svg(
          "text",
          { x: x + barWidth / 2, y: height - 9, class: "tick middle" },
          day.day.slice(5),
        ),
      );
  });
  return chart;
}

function fillTable(id, cells) {
  document.getElementById(id).replaceChildren(
    ...cells.map((values) => {
      const row = element("tr");
      row.append(
        ...values.map((value, index) => element(index ? "td" : "th", value)),
      );
      row.firstElementChild.scope = "row";
      return row;
    }),
  );
}

const plot = document.querySelector("#timeline");
let timeline;
function draw() {
  if (timeline && plot.clientWidth)
    plot.replaceChildren(timelineChart(timeline, plot.clientWidth));
}
new ResizeObserver(draw).observe(plot);

function render(report) {
  const view = report.view;
  document
    .querySelector("#headline")
    .replaceChildren(
      metric("USDC SUPPLY APR", view.board[0].supplyApr),
      metric("USDC BORROW APR", view.headline.usdcBorrowApr),
      metric("USDC UTILISATION", view.headline.usdcUtilization),
      metric("USDC LIQUIDATED", view.headline.usdcLiquidated),
    );
  timeline = view.byVenue;
  document.querySelector("#report").hidden = false;
  draw();
  fillTable(
    "rates",
    view.board.map((rate) => [
      rate.symbol,
      rate.supplyApr,
      rate.borrowApr,
      rate.utilization,
      rate.supplied,
      rate.borrowed,
    ]),
  );
  fillTable(
    "totals",
    view.totals.map((total) => [
      total.symbol,
      total.liquidated,
      total.flashLoaned,
      total.flashPremium,
    ]),
  );
  fillTable(
    "holdings",
    view.byVenue.map((point) => [
      point.day,
      ...venueSeries.map(([key]) => point[key].toFixed(2)),
    ]),
  );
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

const usd = (atoms) => `$${(Number(atoms) / 1e6).toFixed(2)}`;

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
let liveRun;
let liveExport;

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
  const scope = run?.scope ?? (live ? bindsAt() : undefined);
  const window = scope?.find((bind) => bind.name === "reserve-state").window;
  document.querySelector("#window").textContent = window
    ? `${window.from_time.slice(0, 10)} → ${window.to_time.slice(0, 10)} (UTC)`
    : "";
  document.querySelector("#live-controls").hidden = !live;
  document.querySelector("#recorded-note").hidden =
    live || recording?.metadata.kind !== "fixture";
  document.querySelector("#recorded-error").hidden = live || !recordingFailed;
  for (const id of ["report", "lending-details", "check-details"])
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
    run.metadata.label ?? "Live Testril result";
  document
    .querySelector("#fetch-binds")
    .replaceChildren(
      ...(run.binds ?? run.scope).map((bind) =>
        element(
          "li",
          bind.function_slug + (bind.step ? ` · ${bind.step}` : ""),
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
      message("Fetching lending data…");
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
  if (run.state !== "done" && BigInt(run.spentAtoms) > 0n)
    message(`${run.error} Confirmed charges: ${usd(run.spentAtoms)}.`);
  if (run.state === "done") {
    liveRun = run;
    const seconds =
      (Date.parse(run.finishedAt) - Date.parse(run.startedAt)) / 1000;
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
          message("A run is active in another tab.");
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
  recording = await response.json();
} catch {
  recordingFailed = true;
}
selectMode(mode);
try {
  checkSaved();
} catch (error) {
  message(error.message);
}
