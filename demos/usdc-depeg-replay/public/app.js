import { asOf, costs, sources } from "./costs.js";
import { newPress, runPress } from "../src/press.mjs";
import { connectTestril } from "../src/testril.mjs";
import { connectWallet, runIdentity } from "../src/wallet.mjs";
import {
  discardAttempt,
  runLock,
  savedStatus,
  saveIntent,
} from "./run-journal.js";

const demo = "usdc-depeg-replay";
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

function metric(label, value, note) {
  const node = element("div");
  node.append(element("span", label, "label"), element("strong", value));
  if (note) node.append(element("span", note));
  return node;
}

function timelineChart(timeline, width) {
  const compact = width < 500;
  const height = compact ? 276 : 232;
  const pad = { left: 55, right: 13 };
  const price = { top: 34, bottom: Math.round(height * 0.44) };
  const burns = { top: Math.round(height * 0.58), bottom: height - 30 };
  const x = (i) =>
    pad.left + (i / (timeline.length - 1)) * (width - pad.left - pad.right);
  const prices = timeline.map((point) => point.priceValue);
  const [low, high] = [Math.min(...prices), Math.max(...prices)];
  const priceY = (v) =>
    price.bottom - ((v - low) / (high - low || 1)) * (price.bottom - price.top);
  const bars = timeline.map((point) => point.netBurnMillions);
  const reach = Math.max(...bars.map(Math.abs)) || 1;
  const zero = (burns.top + burns.bottom) / 2;
  const barY = (v) => zero - (v / reach) * ((burns.bottom - burns.top) / 2);
  const barWidth = Math.max(
    (width - pad.left - pad.right) / timeline.length - 1,
    0.8,
  );
  const chart = svg("svg", {
    viewBox: `0 0 ${width} ${height}`,
    role: "img",
    "aria-label": "Chainlink USDC/USD answer and net USDC burns per hour",
  });
  chart.append(
    svg("text", { x: pad.left, y: 18, class: "series-label" }, "USDC/USD"),
    svg(
      "text",
      { x: pad.left - 8, y: priceY(high) + 4, class: "tick end" },
      `$${high.toFixed(3)}`,
    ),
    svg(
      "text",
      { x: pad.left - 8, y: priceY(low) + 4, class: "tick end" },
      `$${low.toFixed(3)}`,
    ),
    svg("polyline", {
      points: prices.map((v, i) => `${x(i)},${priceY(v)}`).join(" "),
      class: "line",
    }),
    svg(
      "text",
      { x: pad.left, y: burns.top - 9, class: "series-label" },
      "Hourly net burn",
    ),
    svg(
      "text",
      { x: pad.left - 8, y: barY(reach) + 4, class: "tick end" },
      `+${reach.toFixed(0)}M`,
    ),
    svg(
      "text",
      { x: pad.left - 8, y: barY(-reach) + 4, class: "tick end" },
      `−${reach.toFixed(0)}M`,
    ),
    svg("line", {
      x1: pad.left,
      x2: width - pad.right,
      y1: zero,
      y2: zero,
      class: "axis",
    }),
  );
  timeline.forEach((point, i) => {
    const y = barY(point.netBurnMillions);
    chart.append(
      svg("rect", {
        x: x(i) - barWidth / 2,
        y: Math.min(y, zero),
        width: barWidth,
        height: Math.max(Math.abs(y - zero), 0.5),
        class: point.netBurnMillions >= 0 ? "burn" : "mint",
      }),
    );
  });
  chart.append(
    svg(
      "text",
      { x: pad.left, y: height - 8, class: "tick" },
      timeline[0].label,
    ),
    svg(
      "text",
      { x: width - pad.right, y: height - 8, class: "tick end" },
      timeline.at(-1).label,
    ),
  );
  return chart;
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
      metric("LOWEST PRICE", view.lowest.price, view.lowest.hour),
      metric("PEAK NET BURN", view.peakBurn.amount, view.peakBurn.hour),
      metric("USDC BURNED", view.burned),
      metric("USDC MINTED", view.minted),
    );
  timeline = view.timeline;
  document.querySelector("#report").hidden = false;
  draw();
  document.querySelector("#burners").replaceChildren(
    ...view.burners.map((burner) => {
      const row = element("tr");
      row.append(
        element("td", burner.address),
        element("td", burner.share),
        element("td", burner.amount),
      );
      return row;
    }),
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

// Three decimals, but amounts under $0.001 keep their digits so a tiny paid
// run never reads $0.000. The exact atoms stay in Sources and payment details.
function shownUsd(atoms) {
  const micro = BigInt(atoms);
  const digits =
    micro < 1000n
      ? micro.toString().padStart(6, "0")
      : (((micro + 500n) / 1000n) * 1000n).toString().padStart(6, "0");
  const whole = digits.slice(0, -6) || "0";
  return `$${whole}.${digits.slice(-6).replace(/(?<=\d\d)0+$/, "")}`;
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
let liveRun;
let liveExport;

let recordedFees;

function renderCosts(live) {
  const section = document.querySelector("#costs");
  section.hidden = live && !liveRun;
  document.querySelector("#testril-fees").textContent =
    live && liveRun ? shownUsd(liveRun.spentAtoms) : recordedFees;
  for (const historical of document.querySelectorAll("[data-historical]"))
    historical.hidden = live;
}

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
  document.querySelector("#recorded-error").hidden = live || !recordingFailed;
  for (const id of ["report", "burner-details", "check-details"])
    document.getElementById(id).hidden = !run;
  document.querySelector("#run-details").hidden =
    !run && (!live || !evidence.textContent);
  evidence.hidden = !live || !evidence.textContent;
  exportLink.hidden = !run;
  renderCosts(live);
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
      message("Fetching the replay…");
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
    const cost = document.querySelector("#cost");
    cost.textContent = `Live run · ${shownUsd(run.spentAtoms)} paid · ${seconds.toFixed(1)} s`;
    cost.hidden = false;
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
          message("A replay is running in another tab.");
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

for (const [approach, fees, effort, catchText] of costs) {
  const row = document.querySelector("#cost-rows").insertRow();
  row.append(element("th", approach));
  row.firstChild.scope = "row";
  const feesCell = row.insertCell();
  feesCell.textContent = fees;
  if (approach === "Testril") {
    feesCell.id = "testril-fees";
    recordedFees = fees;
  }
  for (const text of [effort, catchText]) row.insertCell().textContent = text;
}
const recordingUrl = "recordings/historical-run.json";
for (const [label, url] of sources) {
  const link = element("a", label);
  link.href = url;
  const item = element("li");
  item.append(link, ` · checked ${asOf}`);
  if (url === recordingUrl) item.dataset.historical = "";
  document.querySelector("#source-links").append(item);
}

try {
  const response = await fetch("recordings/historical-run.json");
  if (!response.ok) throw new Error();
  const loaded = await response.json();
  if (!loaded?.report?.view?.timeline || !loaded.report.checks)
    throw new Error();
  recording = loaded;
  if (
    typeof recording.spentAtoms === "string" &&
    /^\d+$/.test(recording.spentAtoms)
  ) {
    const paid = shownUsd(recording.spentAtoms);
    recordedFees = paid;
    document.querySelector("#method-amount").textContent = paid;
    document.querySelector("#method-cost").hidden = false;
  }
} catch {
  recordingFailed = true;
}
selectMode(mode);
try {
  checkSaved();
} catch (error) {
  message(error.message);
}
