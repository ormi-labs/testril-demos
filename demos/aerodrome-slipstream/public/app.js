import { newPress, runPress } from "../src/press.mjs";
import { days } from "../src/report.mjs";
import { connectTestril } from "../src/testril.mjs";
import { channelStorage, connectWallet, runIdentity } from "../src/wallet.mjs";

const demo = "aerodrome-slipstream";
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

function tableRow(...cells) {
  const row = element("tr");
  row.append(...cells.map((text) => element("td", text)));
  return row;
}

function lineChart({ symbol, series }) {
  const width = 520;
  const height = 220;
  const pad = { left: 64, right: 12, top: 16, bottom: 28 };
  const values = series.map((point) => point.millions);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const x = (i) =>
    pad.left + (i / (series.length - 1)) * (width - pad.left - pad.right);
  const y = (v) =>
    pad.top +
    (1 - (v - min) / (max - min || 1)) * (height - pad.top - pad.bottom);
  const chart = svg("svg", {
    viewBox: `0 0 ${width} ${height}`,
    role: "img",
    "aria-label": `${symbol} dollar volume per day`,
  });
  chart.append(
    svg("line", {
      x1: pad.left,
      x2: width - pad.right,
      y1: height - pad.bottom,
      y2: height - pad.bottom,
      class: "axis",
    }),
    svg(
      "text",
      { x: pad.left - 8, y: y(max) + 4, class: "tick end" },
      `${max.toFixed(0)}M`,
    ),
    svg(
      "text",
      { x: pad.left - 8, y: y(min) + 4, class: "tick end" },
      `${min.toFixed(0)}M`,
    ),
    svg("text", { x: pad.left, y: height - 8, class: "tick" }, series[0].day),
    svg(
      "text",
      { x: width - pad.right, y: height - 8, class: "tick end" },
      series.at(-1).day,
    ),
    svg(
      "text",
      { x: pad.left + 8, y: pad.top + 4, class: "series-label" },
      symbol,
    ),
    svg("polyline", {
      points: values.map((v, i) => `${x(i)},${y(v)}`).join(" "),
      class: "line",
    }),
  );
  return chart;
}

function render(report) {
  const view = report.view;
  document
    .querySelector("#headline")
    .replaceChildren(
      metric(
        "POOLS TRADED",
        String(view.poolCount),
        `of ${view.listedCount} the factories created`,
      ),
      metric("SWAPS", view.totalSwaps),
      metric(
        "USDC VOLUME",
        view.totalDollars,
        `${view.rankedSwapShare} of swaps, in pools with USDC on one side`,
      ),
      view.leader
        ? metric("TOP POOL", view.leader.volume, view.leader.pair)
        : metric("TOP POOL", "—"),
    );
  document
    .querySelector("#chart")
    .replaceChildren(...view.charts.map(lineChart));
  document.querySelector("#ranked-summary").textContent =
    `Top ${view.rankedPools.length} of ${view.rankedCount} pools by USDC volume (paid in plus paid out)`;
  document.querySelector("#unranked-summary").textContent =
    `Top ${view.unrankedPools.length} of ${view.unrankedCount} pools without USDC, by swaps`;
  document
    .querySelector("#pools")
    .replaceChildren(
      ...view.rankedPools.map((pool) =>
        tableRow(pool.rank, pool.pool, pool.pair, pool.swaps, pool.volume),
      ),
    );
  document
    .querySelector("#unranked")
    .replaceChildren(
      ...view.unrankedPools.map((pool) => tableRow(pool.pool, pool.swaps)),
    );
  document.querySelector("#checks-summary").textContent = report.checks.ok
    ? `✓ Cross-check passed (${report.checks.passed.length})`
    : "✗ Cross-check failed";
  document.querySelector("#cross-check").open = !report.checks.ok;
  document
    .querySelector("#checks")
    .replaceChildren(
      ...(report.checks.ok
        ? report.checks.passed.map((text) => element("li", `✓ ${text}`))
        : [element("li", `✗ ${report.checks.error}`, "failed")]),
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
  const window = days(binds);
  const date = (day) => element("span", day, "date");
  document
    .querySelector("#report-window")
    .replaceChildren(
      "Base · UTC days ",
      date(window[0]),
      " to ",
      date(window.at(-1)),
    );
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
