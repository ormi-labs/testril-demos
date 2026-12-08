import { newPress, runPress } from "../src/press.mjs";
import { chains, windowOf } from "../src/report.mjs";
import { connectTestril } from "../src/testril.mjs";
import { channelStorage, connectWallet, runIdentity } from "../src/wallet.mjs";

const demo = "reality-eth-questions";
const dayMs = 86400000;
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

function ladderChart(ladder) {
  const width = 1000;
  const height = 320;
  const pad = { left: 16, right: 16, top: 28, bottom: 52 };
  const levels = ladder.map((step) => step.level);
  const low = Math.min(...levels) - 1;
  const high = Math.max(...levels);
  const slot = (width - pad.left - pad.right) / ladder.length;
  const chart = svg("svg", {
    viewBox: `0 0 ${width} ${height}`,
    role: "img",
    "aria-label": "Bond staked on each answer, on a doubling scale",
  });
  ladder.forEach((step, i) => {
    const barHeight =
      ((step.level - low) / (high - low)) * (height - pad.top - pad.bottom);
    const x = pad.left + i * slot;
    const centre = x + slot / 2;
    chart.append(
      svg("rect", {
        x: x + slot * 0.15,
        y: height - pad.bottom - barHeight,
        width: slot * 0.7,
        height: barHeight,
        class: i === ladder.length - 1 ? "bar last" : "bar",
      }),
      svg(
        "text",
        {
          x: centre,
          y: height - pad.bottom - barHeight - 8,
          class: "value middle",
        },
        step.bond,
      ),
      svg("text", { x: centre, y: height - 28, class: "middle" }, step.answer),
      svg(
        "text",
        { x: centre, y: height - 10, class: "middle" },
        `answer ${i + 1}`,
      ),
    );
  });
  chart.append(
    svg("line", {
      x1: pad.left,
      x2: width - pad.right,
      y1: height - pad.bottom,
      y2: height - pad.bottom,
      class: "axis",
    }),
  );
  return chart;
}

function render(report) {
  const view = report.view;
  document
    .querySelector("#headline")
    .replaceChildren(
      metric("QUESTIONS ASKED", view.asked, `${view.answered} got an answer`),
      metric("ANSWERS GIVEN", view.answers),
      metric("MOST ROUNDS ON ONE QUESTION", view.mostRounds),
      ...view.highestBonds.map(({ chain, bond }) =>
        metric(`HIGHEST BOND ON ${chain.toUpperCase()}`, bond),
      ),
    );
  document.querySelector("#contested-title").textContent =
    `Most disputed: ${view.contested.title} (${view.contested.chain})`;
  document
    .querySelector("#ladder")
    .replaceChildren(ladderChart(view.contested.ladder));
  document.querySelector("#questions-summary").textContent =
    `${view.questions.length} questions with the most answers`;
  document.querySelector("#questions").replaceChildren(
    ...view.questions.map((question) => {
      const row = element("tr");
      row.append(
        element("td", question.title),
        element("td", question.chain),
        element("td", String(question.answers)),
        element("td", question.topBond),
        element("td", question.leading),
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
  const { from_time, to_time } = windowOf(binds, chains[0]);
  const date = (day) => element("span", day, "date");
  document
    .querySelector("#report-window")
    .replaceChildren(
      date(from_time.slice(0, 10)),
      " to ",
      date(new Date(Date.parse(to_time) - dayMs).toISOString().slice(0, 10)),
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
