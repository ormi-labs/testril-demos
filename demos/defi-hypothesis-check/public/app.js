import { asOf, costs, sources, workload } from "./alt-costs.js";

const $ = (id) => document.getElementById(id);
const signals = ["L2-curator", "naive-0.95"];
const names = ["Curators", "Utilization ≥ 95%"];
const percent = (value) => `${Math.round(100 * value)}%`;
const decimal = (value) => value.toFixed(2);

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function svg(name, attributes, text) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", name);
  for (const [key, value] of Object.entries(attributes))
    node.setAttribute(key, value);
  if (text !== undefined) node.textContent = text;
  return node;
}

// Two columns on a 0–100% scale; `share` is the fraction of the scale.
function columns(label, rows, { width = 160, bar = 50, gap = 12, size } = {}) {
  const chart = svg("svg", {
    viewBox: `0 0 ${width} 112`,
    preserveAspectRatio: "none",
    role: "img",
    "aria-label": `${label}. ${rows
      .map(({ name, value }) => `${name} ${value}`)
      .join(". ")}.`,
  });
  const plot = element("div", "plot");
  if (size) plot.style.maxWidth = `${size}px`;
  const top = 20;
  const base = 106;
  const left = (width - 2 * bar - gap) / 2;
  for (const [index, { share, value, kind }] of rows.entries()) {
    const x = left + index * (bar + gap);
    const height = (base - top) * share;
    chart.append(
      svg("rect", { x, y: base - height, width: bar, height, class: kind }),
    );
    // HTML labels keep one font size whatever the SVG's rendered scale.
    const label = element("span", "bar-label", value);
    label.style.left = `${(100 * (x + bar / 2)) / width}%`;
    label.style.bottom = `${(100 * (height + 6)) / 112}%`;
    plot.append(label);
  }
  chart.append(
    svg("path", {
      d: `M ${left - 14} ${base} H ${left + 2 * bar + gap + 14}`,
      class: "axis",
    }),
  );
  plot.prepend(chart);
  return plot;
}

function predictedColumns(label, counts, options = {}) {
  return columns(
    label,
    signals.map((signal, index) => {
      const { caught, freezes } = counts[signal];
      const share = freezes ? caught / freezes : 0;
      const value = options.percent
        ? `${caught}/${freezes} (${percent(share)})`
        : `${caught} / ${freezes}`;
      return {
        name: names[index],
        kind: index ? "naive" : "curator",
        share,
        value,
      };
    }),
    options,
  );
}

function renderRecording(recording) {
  const chart = $("chart");
  const events = element("div", "events");
  for (const window of recording.windows.filter((w) => !w.control)) {
    const group = element("section", "event");
    group.append(
      element("h3", "", window.label),
      element("p", "event-total", `${window.freezes} freezes`),
      predictedColumns(window.label, window.signals),
    );
    events.append(group);
  }

  const summary = recording.summary;
  const metrics = signals.map((signal) => recording.metrics[signal]);
  const overall = element("section", "overall");
  overall.append(
    element("h3", "", "Overall"),
    element("p", "event-total", `${summary[signals[0]].freezes} freezes`),
    predictedColumns(
      "Overall",
      Object.fromEntries(
        signals.map((signal) => [
          signal,
          {
            caught: summary[signal].leads.length,
            freezes: summary[signal].freezes,
          },
        ]),
      ),
      { width: 240, bar: 84, gap: 16, size: 340, percent: true },
    ),
  );
  chart.append(events, overall);

  const [curator, naive] = metrics;
  const [curatorRaw, naiveRaw] = signals.map((s) => summary[s]);
  $("results").textContent =
    `Curators predicted ${(100 * curator.recall).toFixed(1)}% of freezes (needed 30%). ` +
    `Alerts were right ${(100 * curator.precision).toFixed(1)}% vs ${(100 * naive.precision).toFixed(1)}%. ` +
    `The edge over chance was ${decimal(curator.lift)}× vs ${decimal(naive.lift)}× ` +
    `(${decimal(curator.lift / naive.lift)}×, needed 1.5×). ` +
    `Quiet-market alerts: ${decimal(curator.controlRate)} vs ${decimal(naive.controlRate)} per market-month. ` +
    `Freezes predicted by window (curators vs utilization ≥ 95%): ` +
    recording.windows
      .map(
        (w) =>
          `${w.id} ${w.label} ${w.signals[signals[0]].caught} vs ${w.signals[signals[1]].caught} of ${w.freezes}`,
      )
      .join("; ") +
    `. Total predicted: ${curatorRaw.leads.length} vs ${naiveRaw.leads.length} of ${curatorRaw.freezes}.`;
  $("windows").textContent =
    "Windows: " +
    recording.windows
      .map(
        ({ id, label, firstBlock, lastBlock }) =>
          `${id} ${label} (blocks ${firstBlock.toLocaleString("en-US")}–${lastBlock.toLocaleString("en-US")})`,
      )
      .join(" · ");
}

for (const [approach, fees, effort, catchText] of costs) {
  const row = $("cost-rows").insertRow();
  const label = document.createElement("th");
  label.scope = "row";
  label.textContent = approach;
  row.append(label);
  for (const text of [fees, effort, catchText])
    row.insertCell().textContent = text;
}

$("cost-workload").textContent = workload;
for (const [label, url, date] of sources) {
  const item = document.createElement("li");
  const link = document.createElement("a");
  link.href = url;
  link.textContent = label;
  item.append(link, ` · checked ${asOf}`);
  if (date) item.append(` (${date})`);
  $("source-links").append(item);
}

try {
  const response = await fetch($("run-export").href);
  if (!response.ok) throw new Error("Recording unavailable");
  renderRecording(await response.json());
} catch {
  $("recorded-error").hidden = false;
}
