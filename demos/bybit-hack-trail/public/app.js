import { newPress, runPress } from "../src/press.mjs";
import { readRecording } from "../src/recording.mjs";
import { alternatives, asOf, sources } from "./costs.js";
import { formatExact, formatWhole, hourLabel } from "../src/report.mjs";
import { stateAt } from "../src/timeline.mjs";
import { connectTestril } from "../src/testril.mjs";
import { connectWallet, runIdentity } from "../src/wallet.mjs";
import {
  discardAttempt,
  runLock,
  savedStatus,
  saveIntent,
} from "./run-journal.js";

const demo = "bybit-hack-trail";
const svgNs = "http://www.w3.org/2000/svg";
const tokenColors = { stETH: "#2f6f9f", mETH: "#b0652a", cmETH: "#7a3f9b" };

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

function link(source) {
  const node = element("a", source.label);
  node.href = source.url;
  node.target = "_blank";
  node.rel = "noopener noreferrer";
  return node;
}

const nodeWidth = 124;
const nodeHeight = 46;
const rowGap = 70;
const minFlowWidth = 640;

const state = {
  view: null,
  hour: 0,
  symbols: [],
  wallet: null,
  selected: null,
};
const flowBox = document.querySelector("#flow");
const balancesBox = document.querySelector("#balances");
const slider = document.querySelector("#hour");

function layoutOf(view, width) {
  const nodes = [...view.wallets, view.untracked];
  const columns = view.untracked.column + 1;
  const rows = Array.from({ length: columns }, () => []);
  for (const node of nodes) rows[node.column].push(node);
  const tallest = Math.max(...rows.map((column) => column.length));
  const span = (width - nodeWidth - 24) / Math.max(columns - 1, 1);
  const place = new Map();
  rows.forEach((column, index) =>
    column.forEach((node, row) =>
      place.set(node.id, {
        x: 12 + index * span,
        y: 12 + ((tallest - column.length) / 2 + row) * rowGap,
      }),
    ),
  );
  return { place, height: 24 + (tallest - 1) * rowGap + nodeHeight };
}

function routePath(from, to) {
  const [startX, startY] = [from.x + nodeWidth, from.y + nodeHeight / 2];
  const [endX, endY] = [to.x, to.y + nodeHeight / 2];
  const reach = Math.max(40, Math.abs(endX - startX) / 2);
  return `M${startX},${startY} C${startX + reach},${startY} ${endX - reach},${endY} ${endX},${endY}`;
}

const unitLabel = () =>
  state.symbols.length === state.view.tokens.length
    ? "tokens"
    : state.symbols[0];

function describeNode(node, now) {
  const box = document.querySelector("#selection");
  const details = [element("strong", node.label)];
  if (node.address) {
    details.push(element("code", node.address));
    for (const symbol of state.symbols)
      details.push(
        element(
          "span",
          `${symbol} at ${hourLabel(state.view.hours[state.hour])}: ${formatExact(now.held[node.id][symbol])}`,
        ),
      );
    for (const source of node.sources) {
      const line = element("span", "Source: ");
      line.append(link(source));
      details.push(line);
    }
  } else {
    const received = now.edges.filter((edge) => edge.to === node.id);
    for (const symbol of state.symbols)
      details.push(
        element(
          "span",
          `${symbol} received so far: ${formatExact(
            received.reduce(
              (sum, edge) => sum + (edge.cumulative[symbol] ?? 0n),
              0n,
            ),
          )}`,
        ),
      );
    details.push(
      element(
        "span",
        "Every address outside the six trail addresses, taken together.",
      ),
    );
  }
  box.replaceChildren(...details);
}

function describeEdge(edge, view) {
  const name = (id) =>
    [...view.wallets, view.untracked].find((node) => node.id === id).label;
  const box = document.querySelector("#selection");
  box.replaceChildren(
    element("strong", `${name(edge.from)} → ${name(edge.to)}`),
    ...state.symbols.map((symbol) =>
      element(
        "span",
        `${symbol}: ${formatExact(edge.cumulative[symbol] ?? 0n)} so far, ${formatExact(edge.thisHour[symbol] ?? 0n)} in this hour`,
      ),
    ),
  );
}

function select(kind, id, eventType) {
  state.selected = { kind, id };
  const now = stateAt(state.view, state.hour, state.symbols);
  if (
    eventType !== "pointerenter" &&
    kind === "node" &&
    state.view.wallets.some((node) => node.id === id)
  ) {
    state.wallet = id;
    drawBalances();
  }
  for (const node of flowBox.querySelectorAll(".node"))
    node.classList.toggle("selected", node.dataset.id === id);
  describeSelected(now);
  document.querySelector("#selection").hidden = false;
}

function describeSelected(now) {
  const { kind, id } = state.selected ?? {};
  if (kind === "node")
    describeNode(
      [...state.view.wallets, state.view.untracked].find((n) => n.id === id),
      now,
    );
  const edge = kind === "edge" && now.edges.find((e) => e.key === id);
  if (edge) describeEdge(edge, state.view);
}

function activate(target, action) {
  target.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    action();
  });
}

function drawFlow(now) {
  const view = state.view;
  const width = Math.max(flowBox.clientWidth, minFlowWidth);
  const { place, height } = layoutOf(view, width);
  const chart = svg("svg", {
    viewBox: `0 0 ${width} ${height}`,
    width,
    height,
    role: "group",
    "aria-label": "Flow of funds between the trail addresses",
  });
  const biggest = now.edges.reduce(
    (most, edge) => (edge.wholeTotal > most ? edge.wholeTotal : most),
    1n,
  );
  for (const edge of now.edges) {
    const path = routePath(place.get(edge.from), place.get(edge.to));
    const share = Math.sqrt(
      Number((edge.cumulativeTotal * 1000n) / biggest) / 1000,
    );
    chart.append(svg("path", { d: path, class: "ghost" }));
    if (edge.cumulativeTotal > 0n)
      chart.append(
        svg("path", {
          d: path,
          class: edge.active ? "route active" : "route",
          "stroke-width": 2 + share * 16,
        }),
      );
    const hit = svg("path", {
      d: path,
      class: "hit",
      tabindex: 0,
      role: "button",
      "aria-label": `Route ${edge.from} to ${edge.to}`,
    });
    activate(hit, () => select("edge", edge.key, "click"));
    for (const event of ["pointerenter", "focus", "click"])
      hit.addEventListener(event, () => select("edge", edge.key, event));
    chart.append(hit);
  }
  for (const node of [...view.wallets, view.untracked]) {
    const { x, y } = place.get(node.id);
    const received = now.edges
      .filter((edge) => edge.to === node.id)
      .reduce((sum, edge) => sum + edge.cumulativeTotal, 0n);
    const amount = node.address ? now.balances[node.id] : received;
    const group = svg("g", {
      class: `node${amount > 0n ? " holds" : ""}${state.selected?.id === node.id ? " selected" : ""}`,
      "data-id": node.id,
      transform: `translate(${x},${y})`,
      tabindex: 0,
      role: "button",
      "aria-label": node.label,
    });
    group.append(
      svg("rect", { width: nodeWidth, height: nodeHeight, rx: 6 }),
      svg("text", { x: 8, y: 19, class: "node-name" }, node.short),
      svg(
        "text",
        { x: 8, y: 36 },
        `${formatWhole(amount)} ${node.address ? unitLabel() : "received"}`,
      ),
    );
    activate(group, () => select("node", node.id, "click"));
    for (const event of ["pointerenter", "focus", "click"])
      group.addEventListener(event, () => select("node", node.id, event));
    chart.append(group);
  }
  chart.style.width = `${width}px`;
  chart.style.height = `${height}px`;
  flowBox.replaceChildren(chart);
}

function drawBalances() {
  const view = state.view;
  const width = balancesBox.clientWidth;
  if (!width) return;
  const wallet = view.wallets.find((entry) => entry.id === state.wallet);
  const height = 210;
  const pad = { left: 55, right: 13, top: 54, bottom: 30 };
  const series = state.symbols.map((symbol) => ({
    symbol,
    values: wallet.balances[symbol].map(
      (amount) => Number(BigInt(amount) / 10n ** 15n) / 1000,
    ),
  }));
  const top = Math.max(...series.flatMap((entry) => entry.values), 1);
  const x = (i) =>
    pad.left + (i / (view.hours.length - 1)) * (width - pad.left - pad.right);
  const y = (v) =>
    height - pad.bottom - (v / top) * (height - pad.top - pad.bottom);
  const chart = svg("svg", {
    viewBox: `0 0 ${width} ${height}`,
    role: "img",
    "aria-label": `Hourly token balances of ${wallet.label}`,
  });
  chart.append(
    svg(
      "text",
      { x: pad.left, y: 18, class: "series-label" },
      `${wallet.label}, hourly balance`,
    ),
    svg(
      "text",
      { x: pad.left - 8, y: y(top) + 4, class: "tick end" },
      formatWhole(BigInt(Math.round(top)) * 10n ** 18n),
    ),
    svg("text", { x: pad.left - 8, y: y(0) + 4, class: "tick end" }, "0"),
    svg("line", {
      x1: pad.left,
      x2: width - pad.right,
      y1: y(0),
      y2: y(0),
      class: "axis",
    }),
  );
  state.symbols.forEach((symbol, index) => {
    const left = pad.left + 70 * index;
    chart.append(
      svg("rect", {
        x: left,
        y: 28,
        width: 10,
        height: 10,
        fill: tokenColors[symbol],
      }),
      svg("text", { x: left + 14, y: 37, class: "tick" }, symbol),
    );
  });
  for (const entry of series)
    chart.append(
      svg("polyline", {
        points: entry.values.map((v, i) => `${x(i)},${y(v)}`).join(" "),
        class: "line",
        stroke: tokenColors[entry.symbol],
      }),
    );
  chart.append(
    svg("line", {
      x1: x(state.hour),
      x2: x(state.hour),
      y1: pad.top - 6,
      y2: y(0),
      class: "cursor",
    }),
    svg(
      "text",
      { x: pad.left, y: height - 8, class: "tick" },
      hourLabel(view.hours[0]),
    ),
    svg(
      "text",
      { x: width - pad.right, y: height - 8, class: "tick end" },
      hourLabel(view.hours.at(-1)),
    ),
  );
  for (const entry of series)
    chart.append(
      svg("circle", {
        cx: x(state.hour),
        cy: y(entry.values[state.hour]),
        r: 4,
        fill: tokenColors[entry.symbol],
        class: "dot",
      }),
    );
  const pick = (event) => {
    const box = chart.getBoundingClientRect();
    const fraction =
      (event.clientX - box.left - pad.left * (box.width / width)) /
      (box.width - (pad.left + pad.right) * (box.width / width));
    stopPlaying();
    setHour(
      Math.round(Math.min(Math.max(fraction, 0), 1) * (view.hours.length - 1)),
    );
  };
  chart.addEventListener("pointerdown", pick);
  balancesBox.replaceChildren(chart);
}

function drawTable(now) {
  const view = state.view;
  document.querySelector("#wallet-head").replaceChildren(
    ...(() => {
      const row = element("tr");
      row.append(
        element("th", "Label"),
        element("th", "Address"),
        element("th", "Source"),
        ...state.symbols.map((symbol) => element("th", symbol)),
      );
      return [row];
    })(),
  );
  document.querySelector("#wallets").replaceChildren(
    ...view.wallets.map((wallet) => {
      const row = element("tr");
      const sources = element("td");
      wallet.sources.forEach((source, index) => {
        if (index) sources.append(" · ");
        sources.append(link(source));
      });
      row.append(
        element("td", wallet.label),
        element("td", wallet.address),
        sources,
        ...state.symbols.map((symbol) =>
          element("td", formatWhole(now.held[wallet.id][symbol])),
        ),
      );
      return row;
    }),
  );
}

function drawAll() {
  const view = state.view;
  if (!view) return;
  const now = stateAt(view, state.hour, state.symbols);
  slider.value = String(state.hour);
  const hourText = hourLabel(view.hours[state.hour]);
  document.querySelector("#hour-label").textContent = hourText;
  slider.setAttribute("aria-valuetext", hourText);
  drawFlow(now);
  drawBalances();
  drawTable(now);
  describeSelected(now);
}

function setHour(hour) {
  state.hour = Math.min(Math.max(hour, 0), state.view.hours.length - 1);
  drawAll();
}

let timer;
const play = document.querySelector("#play");
function stopPlaying() {
  clearInterval(timer);
  timer = undefined;
  play.textContent = "Play";
  play.setAttribute("aria-pressed", "false");
}
play.addEventListener("click", () => {
  if (timer) return stopPlaying();
  if (state.hour === state.view.hours.length - 1) state.hour = 0;
  play.textContent = "Pause";
  play.setAttribute("aria-pressed", "true");
  timer = setInterval(() => {
    if (state.hour >= state.view.hours.length - 1) return stopPlaying();
    setHour(state.hour + 1);
  }, 120);
});
slider.addEventListener("input", () => {
  stopPlaying();
  setHour(Number(slider.value));
});
for (const button of document.querySelectorAll("[data-jump]"))
  button.addEventListener("click", () => {
    stopPlaying();
    const last = state.view.hours.length - 1;
    setHour(
      {
        hack: state.view.hackHour,
        day: state.view.hackHour + 24,
        end: last,
      }[button.dataset.jump],
    );
  });

function chooseTokens(choice) {
  const all = state.view.tokens.map((token) => token.symbol);
  state.symbols = choice === "All" ? all : [choice];
  if (state.selected?.kind === "edge") {
    state.selected = null;
    document.querySelector("#selection").hidden = true;
  }
  for (const button of document.querySelectorAll("#tokens button"))
    button.setAttribute("aria-pressed", String(button.textContent === choice));
  drawAll();
}

function showRun(view) {
  if (state.view !== view) {
    stopPlaying();
    state.view = view;
    state.hour = view.hackHour ?? 0;
    for (const jump of ["hack", "day"])
      document.querySelector(`[data-jump="${jump}"]`).hidden =
        view.hackHour === null;
    state.wallet = view.wallets[1].id;
    state.selected = null;
    document.querySelector("#selection").hidden = true;
    state.symbols = view.tokens.map((token) => token.symbol);
    document.querySelector("#tokens").replaceChildren(
      ...["All", ...state.symbols].map((choice) => {
        const button = element("button", choice, "chip");
        button.type = "button";
        button.addEventListener("click", () => chooseTokens(choice));
        return button;
      }),
    );
    chooseTokens("All");
  }
  drawAll();
}

new ResizeObserver(drawAll).observe(balancesBox);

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
  document.querySelector("#token-sources").replaceChildren(
    ...report.view.tokens.map((token) => {
      const item = element("li", `${token.symbol} ${token.address} · `);
      item.append(link(token.source));
      return item;
    }),
  );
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

const usd = (atoms) => `$${(Number(atoms) / 1e6).toFixed(2)}`;

function showCosts(testrilFees) {
  const rows = [
    [
      "Testril",
      testrilFees,
      "Minutes, two MCP query types across six wallets",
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

function selectMode(next) {
  stopPlaying();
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
  document.querySelector("#recorded-cost").hidden =
    live || recordingFailed || recordingIsFixture;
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
    document.querySelector("#cost").textContent =
      `Live run · ${usd(run.spentAtoms)} paid · ${seconds.toFixed(1)} s · $0.50 spending cap`;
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
  const { fixture, spentAtoms, quotedAtoms } = readRecording(loaded);
  recording = loaded;
  recordingIsFixture = fixture;
  showCosts(fixture ? `${usd(quotedAtoms)} (est.)` : usd(spentAtoms));
  if (!fixture)
    document.querySelector("#recorded-cost").textContent =
      `This recorded run paid ${usd(spentAtoms)} in total for its quotes.`;
} catch {
  recordingFailed = true;
  showCosts("Unavailable");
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
