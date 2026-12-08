import { newPress, runPress } from "../src/press.mjs";
import { windowDaysOf } from "../src/report.mjs";
import { connectTestril } from "../src/testril.mjs";
import { channelStorage, connectWallet, runIdentity } from "../src/wallet.mjs";

const demo = "eth-staking-scoreboard";
const svgNs = "http://www.w3.org/2000/svg";
const width = 520;
const height = 260;
const pad = { left: 62, right: 12, top: 16, bottom: 32 };
const plotHeight = height - pad.top - pad.bottom;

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

const compactAmount = (value) =>
  value >= 1e6
    ? `${(value / 1e6).toFixed(2)}M`
    : value >= 1e3
      ? `${(value / 1e3).toFixed(1)}K`
      : value.toFixed(0);

function lineChart({ symbol, series }) {
  const days = series.map((point) => point.day);
  const amounts = series.map((point) => point.amount);
  const min = Math.min(...amounts);
  const max = Math.max(...amounts);
  const x = (i) =>
    pad.left + (i / (days.length - 1)) * (width - pad.left - pad.right);
  const y = (v) => pad.top + (1 - (v - min) / (max - min)) * plotHeight;
  const chart = svg("svg", {
    viewBox: `0 0 ${width} ${height}`,
    role: "img",
    "aria-label": `${symbol} per day`,
  });
  chart.append(
    svg("line", {
      x1: pad.left,
      x2: width - pad.right,
      y1: pad.top + plotHeight,
      y2: pad.top + plotHeight,
      class: "axis",
    }),
    svg(
      "text",
      { x: pad.left - 8, y: y(max) + 5, class: "tick end" },
      compactAmount(max),
    ),
    svg(
      "text",
      { x: pad.left - 8, y: y(min) + 5, class: "tick end" },
      compactAmount(min),
    ),
    svg("text", { x: pad.left, y: height - 8, class: "tick" }, days[0]),
    svg(
      "text",
      { x: width - pad.right, y: height - 8, class: "tick end" },
      days.at(-1),
    ),
    svg(
      "text",
      {
        x: (pad.left + width - pad.right) / 2,
        y: pad.top + 14,
        class: "series-label middle",
      },
      symbol,
    ),
    svg("polyline", {
      points: series.map((point, i) => `${x(i)},${y(point.amount)}`).join(" "),
      class: "line",
    }),
  );
  return chart;
}

function renderChecks(checks) {
  document.querySelector("#checks-summary").textContent = checks.ok
    ? `✓ Cross-check passed (${checks.passed.length})`
    : "✗ Cross-check failed";
  document.querySelector("#cross-check").open = !checks.ok;
  document
    .querySelector("#checks")
    .replaceChildren(
      ...(checks.ok
        ? checks.passed.map((text) => element("li", `✓ ${text}`))
        : [element("li", `✗ ${checks.error}`, "failed")]),
    );
}

function render(report) {
  const view = report.view;
  renderChecks(report.checks);
  document.querySelector("#results").hidden = !view;
  if (!view) return;
  const [, vaults, wbeth, stmatic] = view.venues;
  document
    .querySelector("#headline")
    .replaceChildren(
      metric("LIDO TOTAL", view.lidoTotal),
      metric("STVAULTS", vaults.latest, vaults.change),
      metric("WBETH", wbeth.latest, wbeth.change),
      metric("STMATIC", stmatic.latest, stmatic.change),
    );
  document
    .querySelector("#lines")
    .replaceChildren(...view.venues.map(lineChart));
  document.querySelector("#venues").replaceChildren(
    ...[...view.venues, view.eigenlayer].map((venue) => {
      const row = element("tr");
      row.append(
        element("td", venue.symbol),
        element("td", venue.function),
        element("td", venue.first),
        element("td", venue.latest),
        element("td", venue.change),
      );
      return row;
    }),
  );
}

const usd = (atoms) => `$${(Number(atoms) / 1e6).toFixed(2)}`;
const count = (n) => Number(n).toLocaleString("en-US");

function bindFraction(bind) {
  const part = bind.total ? bind.done / bind.total : 0;
  if (bind.step === "done") return 1;
  if (bind.step === "indexing") return part / 2;
  if (bind.step === "reading") return 0.5 + part / 2;
  return 0;
}

function bindText(bind) {
  if (bind.step === "indexing" && bind.unit)
    return `indexing ${count(bind.done)} / ${count(bind.total)} ${bind.unit}`;
  if (bind.step === "reading")
    return `${bind.jobId === null ? "already indexed · " : ""}reading ${bind.done} / ${bind.total}`;
  if (bind.step === "done")
    return bind.jobId === null ? "already indexed · read" : "indexed · read";
  return bind.step;
}

function renderBinds(binds) {
  document.querySelector("#fetch-binds").replaceChildren(
    ...binds.map((bind) => {
      const item = element("li");
      const bar = element("progress");
      bar.max = 1;
      bar.value = bindFraction(bind);
      item.append(
        element("span", bind.name, "bind-name"),
        bar,
        element("span", bindText(bind), "bind-step"),
      );
      return item;
    }),
  );
}

function renderRun(run) {
  const status = document.querySelector("#fetch-status");
  const overall = document.querySelector("#fetch-overall");
  overall.hidden = document.querySelector("#run-details").hidden = false;
  status.classList.toggle("failed", run.state === "failed");
  const fractions = run.binds.map(bindFraction);
  overall.value = fractions.reduce((a, b) => a + b, 0) / fractions.length;
  renderBinds(run.binds);
  const done = run.binds.filter((bind) => bind.step === "done").length;
  const spent = `${usd(run.spentAtoms)} paid to Testril`;
  if (run.state === "running")
    status.textContent = `${done} of ${run.binds.length} binds · ${spent} so far`;
  if (run.state === "failed") status.textContent = run.error;
  if (run.state === "done") {
    status.textContent = `Fetched ${new Date(run.finishedAt).toLocaleString()} · ${spent}`;
    render(run.report);
  }
  document.querySelector("#report").hidden = run.state !== "done";
}

function offerExport(run) {
  const link = document.querySelector("#run-export");
  URL.revokeObjectURL(link.href);
  link.href = URL.createObjectURL(
    new Blob([JSON.stringify(run, null, 2)], { type: "application/json" }),
  );
  link.hidden = false;
}

function renderWindow(binds) {
  const days = windowDaysOf(binds);
  const date = (day) => element("span", day, "date");
  document
    .querySelector("#report-window")
    .replaceChildren(date(days[0]), " to ", date(days.at(-1)), " (UTC)");
}

renderWindow(newPress(Date.now()).binds);

const depositAtoms = () =>
  BigInt(Math.round(Number(document.querySelector("#deposit").value) * 1e6));

let wallet;

document.querySelector("#connect").addEventListener("click", async () => {
  const status = document.querySelector("#fetch-status");
  if (!window.ethereum) {
    status.textContent = "No browser wallet found. Install one to fetch.";
    return;
  }
  try {
    wallet = await connectWallet(window.ethereum);
  } catch (error) {
    status.textContent = error.message;
    return;
  }
  document.querySelector("#connect").textContent =
    `${wallet.address.slice(0, 6)}…${wallet.address.slice(-4)}`;
  document.querySelector("#fetch").disabled = false;
  status.textContent =
    "Your wallet signs one USDC deposit; the reads draw on it.";
});

document.querySelector("#fetch").addEventListener("click", async () => {
  const button = document.querySelector("#fetch");
  button.disabled = true;
  button.textContent = "Fetching…";
  const { binds, run } = newPress(Date.now());
  renderWindow(binds);
  const { runKey, salt } = runIdentity(localStorage, wallet.address);
  const shown = setInterval(() => renderRun(run), 250);
  await runPress({
    binds,
    run,
    connect: () =>
      connectTestril({
        url: new URL("/mcp", location.href).href,
        wallet,
        runKey,
        salt,
        storage: channelStorage(localStorage),
        depositAtoms: depositAtoms(),
        name: demo,
      }),
  });
  clearInterval(shown);
  renderRun(run);
  offerExport(run);
  button.disabled = false;
  button.textContent = run.state === "done" ? "Fetch again" : "Try again";
});
