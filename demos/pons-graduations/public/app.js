import { newPress, runPress } from "../src/press.mjs";
import { feeDays } from "../src/report.mjs";
import { connectTestril } from "../src/testril.mjs";
import { channelStorage, connectWallet, runIdentity } from "../src/wallet.mjs";

const demo = "pons-graduations";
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

function funnelChart(steps) {
  const width = 1000;
  const rowHeight = 56;
  const labelWidth = 130;
  const max = Math.max(...steps.map((step) => step.count), 1);
  const chart = svg("svg", {
    viewBox: `0 0 ${width} ${steps.length * rowHeight + 10}`,
    role: "img",
    "aria-label": "Tokens launched, graduated and with fees swept",
  });
  steps.forEach((step, i) => {
    const y = 10 + i * rowHeight;
    const barWidth = ((width - labelWidth - 80) * step.count) / max;
    chart.append(
      svg(
        "text",
        { x: labelWidth - 10, y: y + 24, class: "bar-label end" },
        step.label,
      ),
      svg("rect", {
        x: labelWidth,
        y,
        width: barWidth,
        height: 36,
        class: i === 2 ? "bar sweep" : "bar",
      }),
      svg(
        "text",
        { x: labelWidth + barWidth + 10, y: y + 24, class: "bar-label" },
        String(step.count),
      ),
    );
  });
  return chart;
}

function dailyChart(daily) {
  const width = 1000;
  const height = 240;
  const pad = { left: 70, right: 12, top: 16, bottom: 28 };
  const max = Math.max(...daily.map((d) => d.eth), 1e-9);
  const slot = (width - pad.left - pad.right) / daily.length;
  const chart = svg("svg", {
    viewBox: `0 0 ${width} ${height}`,
    role: "img",
    "aria-label": "ETH of fees swept per day",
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
      { x: pad.left - 8, y: pad.top + 4, class: "tick end" },
      `${max.toFixed(2)} ETH`,
    ),
    svg("text", { x: pad.left, y: height - 8, class: "tick" }, daily[0].day),
    svg(
      "text",
      { x: width - pad.right, y: height - 8, class: "tick end" },
      daily.at(-1).day,
    ),
  );
  daily.forEach((d, i) => {
    const h = (d.eth / max) * (height - pad.top - pad.bottom);
    chart.append(
      svg("rect", {
        x: pad.left + i * slot + 2,
        y: height - pad.bottom - h,
        width: slot - 4,
        height: h,
        class: "bar sweep",
      }),
    );
  });
  return chart;
}

function render(report) {
  const view = report.view;
  const [launched, graduated] = view.funnel;
  document
    .querySelector("#headline")
    .replaceChildren(
      metric("LAUNCHED", String(launched.count)),
      metric(
        "GRADUATED",
        String(graduated.count),
        `${view.graduationRate} of launches`,
      ),
      metric("FEES SWEPT", view.swept, `curve volume ${view.volume}`),
      metric(
        "SPLIT",
        `${view.creatorShare} / ${view.buybackShare} / ${view.protocolShare}`,
        "creator / buyback / protocol",
      ),
    );
  document.querySelector("#funnel").replaceChildren(funnelChart(view.funnel));
  document.querySelector("#daily").replaceChildren(dailyChart(view.daily));
  document.querySelector("#tokens").replaceChildren(
    ...view.tokens.map((token) => {
      const row = element("tr");
      row.append(
        element("td", token.label),
        element("td", token.sweeps),
        element("td", token.creator),
        element("td", token.buyback),
        element("td", token.protocol),
        element("td", token.total),
      );
      return row;
    }),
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
  const days = feeDays(binds);
  const date = (day) => element("span", day, "date");
  document
    .querySelector("#report-window")
    .replaceChildren("UTC days ", date(days[0]), " to ", date(days.at(-1)));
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
