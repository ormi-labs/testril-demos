import { newPress, runPress } from "../src/press.mjs";
import { monthsInWindow } from "../src/report.mjs";
import { connectTestril } from "../src/testril.mjs";
import { channelStorage, connectWallet, runIdentity } from "../src/wallet.mjs";

const demo = "ens-name-biography";
const svgNs = "http://www.w3.org/2000/svg";
const width = 1000;
const gutter = { left: 150, right: 16, top: 12 };
const basisPointsPerWhole = 10000;
const rowHeight = 22;
const barRowHeight = 52;
const laneGap = 28;
const axisHeight = 30;
const rowOrder = ["renewal", "owner", "resolver", "address", "wrapper"];
const rowNames = {
  renewal: "Registration / renewal",
  owner: "Owner",
  resolver: "Resolver",
  address: "Address record",
  wrapper: "NameWrapper",
};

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
  const text = element("span");
  text.append(...note);
  node.append(text);
  return node;
}

function laneRows() {
  let y = 0;
  return rowOrder.map((kind) => {
    const height = kind === "renewal" ? barRowHeight : rowHeight;
    const row = { kind, y, height };
    y += height;
    return row;
  });
}

function mark(row, point, x, top) {
  const base = top + row.y + row.height;
  if (row.kind === "renewal") {
    const barHeight = Math.max(
      (point.costBasisPoints / basisPointsPerWhole) * (row.height - 6),
      3,
    );
    return svg("rect", {
      x: x - 3,
      y: base - barHeight - 2,
      width: 6,
      height: barHeight,
      class: `mark ${point.kind}`,
    });
  }
  return svg("circle", {
    cx: x,
    cy: base - row.height / 2,
    r: 5,
    class: `mark ${point.kind}`,
  });
}

function timelineChart(view) {
  const plotWidth = width - gutter.left - gutter.right;
  const x = (share) => gutter.left + share * plotWidth;
  const rows = laneRows();
  const laneHeight = rows.reduce((sum, row) => sum + row.height, 0);
  const height =
    gutter.top + view.subjects.length * (laneHeight + laneGap) + axisHeight;
  const chart = svg("svg", {
    viewBox: `0 0 ${width} ${height}`,
    role: "img",
    "aria-label": "Ownership, resolver, address and renewal events per name",
  });
  view.subjects.forEach((subject, lane) => {
    const top = gutter.top + lane * (laneHeight + laneGap);
    chart.append(
      svg("text", { x: 0, y: top + 12, class: "series-label" }, subject.name),
    );
    for (const row of rows) {
      const y = top + row.y + row.height;
      chart.append(
        svg("line", {
          x1: gutter.left,
          x2: width - gutter.right,
          y1: y,
          y2: y,
          class: "axis",
        }),
        svg(
          "text",
          { x: gutter.left - 8, y: y - row.height / 2 + 4, class: "tick end" },
          rowNames[row.kind],
        ),
      );
    }
    for (const point of subject.marks) {
      const row = rows.find(
        (r) =>
          r.kind === (point.kind === "registration" ? "renewal" : point.kind),
      );
      chart.append(mark(row, point, x(point.position), top));
    }
  });
  const axisY = height - axisHeight + 18;
  for (const { year, share } of view.yearTicks)
    chart.append(svg("text", { x: x(share), y: axisY, class: "tick" }, year));
  return chart;
}

function render(report) {
  const view = report.view;
  document
    .querySelector("#headline")
    .replaceChildren(
      ...view.subjects.flatMap((subject) => [
        metric(`${subject.name.toUpperCase()} RENEWALS`, subject.renewals, [
          `${subject.renewalCost} · paid until `,
          element("span", subject.expires, "date"),
        ]),
        metric(
          `${subject.name.toUpperCase()} OWNER CHANGES`,
          subject.ownerChanges,
          [`now ${subject.owner} · ${subject.addressChanges} address changes`],
        ),
      ]),
    );
  document
    .querySelector("#timeline-chart")
    .replaceChildren(timelineChart(view));
  document.querySelector("#events-summary").textContent =
    `All ${view.timeline.length} events`;
  document.querySelector("#events").replaceChildren(
    ...view.timeline.map((event) => {
      const row = element("tr");
      row.append(
        element("td", event.subject),
        element("td", event.when),
        element("td", event.kind),
        element("td", event.text),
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
  const months = monthsInWindow(binds);
  const date = (day) => element("span", day, "date");
  document
    .querySelector("#report-window")
    .replaceChildren(
      "Registry ",
      date(binds[0].window.from_time.slice(0, 10)),
      " to ",
      date(binds[0].window.to_time.slice(0, 10)),
      " · Address records ",
      date(months[0]),
      " to ",
      date(months.at(-1)),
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
        name: demo,
      }),
  });
  clearInterval(shown);
  renderRun(run);
  offerExport(run);
  button.disabled = false;
  button.textContent = run.state === "done" ? "Fetch again" : "Try again";
});
