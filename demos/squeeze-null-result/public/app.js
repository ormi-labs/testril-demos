import { alternatives, asOf, sources, workload } from "./alt-costs.js";

const $ = (id) => document.getElementById(id);
const percent = (value) => `${(100 * value).toFixed(1)}%`;
const decimal = (value) => value.toFixed(2);
const multiple = (value) => `${decimal(value)}×`;

function svg(name, attributes, text) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", name);
  for (const [key, value] of Object.entries(attributes))
    node.setAttribute(key, value);
  if (text) node.textContent = text;
  return node;
}

function plot(label, a, b, format) {
  const figure = document.createElement("section");
  const title = document.createElement("h3");
  title.textContent = label;
  const chart = svg("svg", {
    viewBox: "0 0 144 62",
    role: "img",
    "aria-label": `${label}. Curator signal ${format(a)}. Simple alarm (utilisation ≥ 95%) ${format(b)}.`,
  });
  const max = Math.max(a, b);
  for (const [index, value] of [a, b].entries()) {
    const x = 25 + index * 57;
    const height = (35 * value) / max;
    chart.append(
      svg("rect", {
        x,
        y: 61 - height,
        width: 38,
        height,
        class: index ? "naive" : "curator",
      }),
      svg(
        "text",
        { x: x + 19, y: 56 - height, "text-anchor": "middle" },
        format(value),
      ),
    );
  }
  chart.append(svg("path", { d: "M 12 61 H 132", class: "axis" }));
  figure.append(title, chart);
  return figure;
}

function renderRecording(recording) {
  const { "L2-curator": curator, "naive-0.95": naive } = recording.metrics;
  for (const [label, field, format] of [
    ["Right when it fires", "precision", percent],
    ["Freezes caught", "recall", percent],
    ["Edge over chance", "lift", multiple],
    ["Alerts in quiet markets, per market-month", "controlRate", decimal],
  ])
    $("chart").append(plot(label, curator[field], naive[field], format));
  $("windows").textContent = recording.windows
    .map(
      ({ id, label, firstBlock, lastBlock }) =>
        `${id} ${label} (blocks ${firstBlock.toLocaleString("en-US")}–${lastBlock.toLocaleString("en-US")})`,
    )
    .join(" · ");
}

for (const [approach, fees, effort, catchText] of alternatives) {
  const row = $("alternative-rows").insertRow();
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
