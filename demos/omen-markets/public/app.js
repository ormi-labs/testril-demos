import { newPress, runPress } from "../src/press.mjs";
import { connectTestril } from "../src/testril.mjs";
import { channelStorage, connectWallet, runIdentity } from "../src/wallet.mjs";

const svgNs = "http://www.w3.org/2000/svg";
const barMarkets = 10;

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

function barChart(markets) {
  const rowHeight = 32;
  const width = 1000;
  const labelWidth = 130;
  const valueWidth = 170;
  const height = markets.length * rowHeight + 10;
  const largest = Math.max(...markets.map((market) => market.cents));
  const chart = svg("svg", {
    viewBox: `0 0 ${width} ${height}`,
    role: "img",
    "aria-label": "Trade volume of the busiest markets",
  });
  markets.forEach((market, index) => {
    const y = 5 + index * rowHeight;
    const barWidth = Math.max(
      (market.cents / largest) * (width - labelWidth - valueWidth),
      1,
    );
    chart.append(
      svg(
        "text",
        { x: labelWidth - 8, y: y + 17, class: "node-label end" },
        market.market,
      ),
      svg("rect", {
        x: labelWidth,
        y,
        width: barWidth,
        height: 22,
        class: "bar",
      }),
      svg(
        "text",
        { x: labelWidth + barWidth + 8, y: y + 17, class: "node-label" },
        market.volume,
      ),
    );
  });
  return chart;
}

function fillTable(selector, rows, fields) {
  document.querySelector(selector).replaceChildren(
    ...rows.map((row) => {
      const node = element("tr");
      node.append(...fields.map((field) => element("td", row[field])));
      return node;
    }),
  );
}

function render(report) {
  const view = report.view;
  document
    .querySelector("#headline")
    .replaceChildren(
      metric("MARKETS CREATED", view.marketCount),
      metric("TRADES", view.tradeCount),
      metric("TRADE VOLUME", view.volume),
      metric(
        "MARKETS ON OTHER COLLATERAL",
        String(
          view.otherCollateral.reduce(
            (sum, token) => sum + Number(token.markets),
            0,
          ),
        ),
      ),
      metric("QUESTIONS ANSWERED", view.answeredCount),
    );
  document
    .querySelector("#volume")
    .replaceChildren(barChart(view.markets.slice(0, barMarkets)));
  document.querySelector("#markets-summary").textContent =
    `Top ${view.markets.length} markets by trade volume`;
  fillTable("#markets", view.markets, [
    "market",
    "creator",
    "trades",
    "volume",
  ]);
  document.querySelector("#answers-summary").textContent =
    `Settling answers (${view.answers.length})`;
  fillTable("#answers", view.answers, [
    "question",
    "answer",
    "bond",
    "finalizes",
  ]);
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
  const { window } = binds.find((bind) => bind.name === "trades");
  const last = new Date(Date.parse(window.to_time) - 86400000);
  document
    .querySelector("#report-window")
    .replaceChildren(
      "Gnosis · ",
      element("span", window.from_time.slice(0, 10), "date"),
      " to ",
      element("span", last.toISOString().slice(0, 10), "date"),
      " (UTC)",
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
        name: "omen-markets",
      }),
  });
  clearInterval(shown);
  renderRun(run);
  offerExport(run);
  button.disabled = false;
  button.textContent = run.state === "done" ? "Fetch again" : "Try again";
});
