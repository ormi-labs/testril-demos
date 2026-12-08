import { newPress, runPress } from "../src/press.mjs";
import { weekOf } from "../src/report.mjs";
import { connectTestril } from "../src/testril.mjs";
import { channelStorage, connectWallet, runIdentity } from "../src/wallet.mjs";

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

function dailyChart(daily) {
  const width = 1000;
  const height = 260;
  const pad = { left: 40, right: 12, top: 32, bottom: 28 };
  const peak = Math.max(1, ...daily.map((day) => day.in + day.out + day.self));
  const slot = (width - pad.left - pad.right) / daily.length;
  const unit = (height - pad.top - pad.bottom) / peak;
  const floor = height - pad.bottom;
  const chart = svg("svg", {
    viewBox: `0 0 ${width} ${height}`,
    role: "img",
    "aria-label": "Incoming and outgoing transfers per day",
  });
  chart.append(
    svg("line", {
      x1: pad.left,
      x2: width - pad.right,
      y1: floor,
      y2: floor,
      class: "axis",
    }),
    svg("text", { x: pad.left - 8, y: pad.top + 4, class: "tick end" }, peak),
    svg("rect", {
      x: pad.left + 8,
      y: 8,
      width: 10,
      height: 10,
      class: "bar in",
    }),
    svg("text", { x: pad.left + 24, y: 17, class: "series-label" }, "incoming"),
    svg("rect", {
      x: pad.left + 104,
      y: 8,
      width: 10,
      height: 10,
      class: "bar out",
    }),
    svg(
      "text",
      { x: pad.left + 120, y: 17, class: "series-label" },
      "outgoing",
    ),
  );
  daily.forEach((day, index) => {
    const x = pad.left + index * slot + slot * 0.15;
    const barWidth = slot * 0.7;
    chart.append(
      svg("rect", {
        x,
        y: floor - day.in * unit,
        width: barWidth,
        height: day.in * unit,
        class: "bar in",
      }),
      svg("rect", {
        x,
        y: floor - (day.in + day.out + day.self) * unit,
        width: barWidth,
        height: (day.out + day.self) * unit,
        class: "bar out",
      }),
      svg(
        "text",
        { x: x + barWidth / 2, y: height - 8, class: "tick middle" },
        `day ${index + 1}`,
      ),
    );
  });
  return chart;
}

function renderWallet(wallet) {
  document.querySelector("#address").textContent = wallet.address;
  document
    .querySelector("#headline")
    .replaceChildren(
      metric("ETH BALANCE", wallet.balance, "at the end of the last day"),
      metric("TRANSFERS", String(wallet.transferCount)),
    );
  document
    .querySelector("#daily-chart")
    .replaceChildren(dailyChart(wallet.daily));
  document.querySelector("#transfers-summary").textContent =
    `Newest ${wallet.transfers.length} of ${wallet.transferCount} transfers`;
  document.querySelector("#transfers").replaceChildren(
    ...wallet.transfers.map((transfer) => {
      const row = element("tr");
      row.append(
        element("td", String(transfer.block)),
        element("td", transfer.direction),
        element("td", transfer.counterparty),
        element("td", transfer.token),
        element("td", transfer.amount),
      );
      return row;
    }),
  );
}

function render(report) {
  const { wallets } = report.view;
  const picker = document.querySelector("#wallet");
  picker.replaceChildren(
    ...wallets.map((wallet, index) => {
      const option = element("option", wallet.name);
      option.value = String(index);
      return option;
    }),
  );
  picker.onchange = () => renderWallet(wallets[Number(picker.value)]);
  renderWallet(wallets[0]);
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
  const { first, last } = weekOf(binds);
  document
    .querySelector("#report-window")
    .replaceChildren(
      "Transfers ",
      element("span", first, "date"),
      " to ",
      element("span", last, "date"),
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
        name: "wallet-lookup",
      }),
  });
  clearInterval(shown);
  renderRun(run);
  offerExport(run);
  button.disabled = false;
  button.textContent = run.state === "done" ? "Fetch again" : "Try again";
});
