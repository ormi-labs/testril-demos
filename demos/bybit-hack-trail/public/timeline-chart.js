import { heistWindow, hourLabel } from "../src/report.mjs";
import { activate, ethOf, svg } from "./dom.js";
import { blockTime } from "./block-times.js";
import { dayLabel, emptiedHour } from "./timeline-model.js";

const thousands = (value) => Math.round(value).toLocaleString("en-US");
const narrow = 520;

// One point set per pixel column: the lowest and highest value in it, so a
// long series draws fast and keeps every peak and step.
export function decimate(values, columns) {
  if (values.length <= columns * 2) return values.map((v, i) => [i, v]);
  const points = [];
  const span = values.length / columns;
  for (let column = 0; column < columns; column++) {
    const from = Math.floor(column * span);
    const to = Math.max(Math.floor((column + 1) * span), from + 1);
    let low = from;
    let high = from;
    for (let i = from; i < to; i++) {
      if (values[i] < values[low]) low = i;
      if (values[i] > values[high]) high = i;
    }
    for (const i of new Set([Math.min(low, high), Math.max(low, high)]))
      points.push([i, values[i]]);
  }
  return points;
}

function niceMax(value) {
  const step = 10 ** Math.floor(Math.log10(Math.max(value, 1)));
  return Math.ceil(value / step) * step;
}

// What each tab draws, from the view alone.
export function scenes(view) {
  const eth = (values) => values.map(ethOf);
  const { dispersal, heist, outside } = view;
  const name = Object.fromEntries(view.wallets.map((w) => [w.id, w.label]));
  const index = (hour) => dispersal.hours.indexOf(hour);
  const marks = [
    ["Theft", index("2025-02-21T14")],
    ["cmETH recovered", index(outside.cmethRecoveredAt)],
    ["Swap Consolidator empties", index(emptiedHour(dispersal))],
    ["83% in bitcoin, reported", index(outside.laundering.reportedOn)],
  ].filter(([, at]) => at >= 0);
  const steps = heist.series.cold1.length;
  return {
    days: {
      count: dispersal.hours.length,
      ticks: dispersal.hours
        .map((hour, at) => [hour, at])
        .filter(([hour]) => hour.endsWith("T00")),
      tickLabel: dayLabel,
      readLabel: (at) => hourLabel(dispersal.hours[at]),
      markerAt: (stop) => stop.hourIndex,
      marks,
      panels: [
        {
          height: 170,
          series: [
            {
              label: "49 dispersal wallets",
              color: 0,
              values: eth(dispersal.all49),
            },
          ],
        },
        {
          height: 84,
          from: index("2025-02-21T17"),
          series: [
            {
              label: name.exp1,
              color: 1,
              values: eth(dispersal.primaryReceiver),
            },
            {
              label: name.exp5,
              color: 2,
              values: eth(dispersal.swapConsolidator),
            },
          ],
        },
      ],
    },
    hours: {
      count: steps,
      ticks: [14, 15, 16, 17].map((hour, k) => [
        `${hour}:00`,
        Math.round((k * (steps - 1)) / 3),
      ]),
      tickLabel: (label) => label,
      readLabel: (at) => {
        const time = blockTime(heist.fromBlock + at);
        return time ? `${time} UTC` : dayLabel(heistWindow.from_time);
      },
      markerAt: (stop) => stop.blockStep,
      marks: [],
      panels: [
        {
          height: 250,
          series: ["cold1", "exp1", "exp2", "exp5", "exp4"].map((id, k) => ({
            label: name[id],
            color: k,
            values: eth(heist.series[id]),
          })),
        },
      ],
    },
  };
}

// Where each series name sits in a narrow chart, wrapped over rows.
function keyLayout(series, width, left) {
  let x = left;
  let row = 0;
  const items = series.map((entry) => {
    const size = entry.label.length * 6.4 + 22;
    if (x + size > width && x > left) {
      x = left;
      row++;
    }
    const item = { entry, x, row };
    x += size;
    return item;
  });
  return { items, rows: row + 1 };
}

export function drawScene(scene, width) {
  const compact = width < narrow;
  const pad = { left: 58, right: compact ? 26 : 124, top: 8, bottom: 22 };
  const keys = scene.panels.map((panel) =>
    compact || panel.series.length > 3
      ? keyLayout(panel.series, width, pad.left)
      : { items: [], rows: 0 },
  );
  // On a narrow chart the key sits above the event labels, so the dotted
  // marker lines do not run through the series name.
  const keyAbove = compact && scene.marks.length ? keys[0].rows * 15 + 6 : 0;
  const header = keyAbove + scene.marks.length * 14;
  const plotWidth = width - pad.left - pad.right;
  const x = (at) => pad.left + (at / (scene.count - 1)) * plotWidth;
  const gaps = keys.map((key) => 24 + key.rows * 15);
  const total =
    pad.top +
    header +
    scene.panels.reduce((sum, panel, i) => sum + panel.height + gaps[i], 0) +
    pad.bottom;
  const chart = svg("svg", {
    viewBox: `0 0 ${width} ${total}`,
    role: "img",
    tabindex: 0,
    "aria-label": "Balances of the trail wallets, with a value readout",
  });
  let top = pad.top + header;
  scene.panels.forEach((panel, index) => {
    const base = top + gaps[index];
    const from = panel.from ?? 0;
    const max = niceMax(
      Math.max(...panel.series.flatMap((s) => s.values.slice(from)), 1),
    );
    const y = (value) => base + panel.height - (value / max) * panel.height;
    for (const fraction of [0, 0.5, 1]) {
      const at = y(max * fraction);
      chart.append(
        svg("line", {
          x1: pad.left,
          x2: width - pad.right,
          y1: at,
          y2: at,
          class: fraction ? "grid" : "axis",
        }),
        svg(
          "text",
          { x: pad.left - 6, y: at + 4, class: "tick end" },
          thousands(max * fraction),
        ),
      );
    }
    for (const entry of panel.series) {
      const points = decimate(entry.values, Math.floor(plotWidth)).filter(
        ([at]) => at >= from,
      );
      chart.append(
        svg("polyline", {
          points: points
            .map(([at, value]) => `${x(at).toFixed(1)},${y(value).toFixed(1)}`)
            .join(" "),
          class: `line series-${entry.color}`,
          "data-series": entry.label,
        }),
      );
    }
    // A name sits at the end of its line, nudged down until none overlaps.
    const ends = panel.series
      .map((entry) => ({ entry, y: y(entry.values.at(-1)) }))
      .sort((a, b) => a.y - b.y);
    for (let i = ends.length - 2; i >= 0; i--)
      if (ends[i].y > ends[i + 1].y - 16) ends[i].y = ends[i + 1].y - 16;
    if (!compact && panel.series.length <= 3)
      for (const end of ends)
        chart.append(
          svg(
            "text",
            {
              x: width - pad.right + 6,
              y: end.y + 4,
              class: `end-label series-${end.entry.color}`,
            },
            end.entry.label,
          ),
        );
    const keyTop = keyAbove && index === 0 ? pad.top : top;
    for (const { entry, x: at, row } of keys[index].items)
      chart.append(
        svg("rect", {
          x: at,
          y: keyTop + 6 + row * 15,
          width: 10,
          height: 10,
          class: `swatch series-${entry.color}`,
        }),
        svg(
          "text",
          { x: at + 14, y: keyTop + 17 + row * 15, class: "key" },
          entry.label,
        ),
      );
    top = base + panel.height;
  });
  // Labels in the right half end at their line. Later ones sit above earlier
  // ones, so no dotted line runs through another label.
  const isLate = (at) => at / (scene.count - 1) > 0.55;
  const rows = [...scene.marks].sort(
    ([, a], [, b]) => isLate(a) - isLate(b) || (isLate(a) ? b - a : a - b),
  );
  rows.forEach(([label, at], row) => {
    const late = isLate(at);
    const y = pad.top + keyAbove + row * 14 + 8;
    chart.append(
      svg("line", { x1: x(at), x2: x(at), y1: y, y2: top, class: "mark" }),
      svg(
        "text",
        {
          x: x(at) + (late ? -4 : 4),
          y,
          class: `mark-label${late ? " end" : ""}`,
        },
        label,
      ),
    );
  });
  const tickGap =
    scene.ticks.length > 1
      ? Math.abs(x(scene.ticks[1][1]) - x(scene.ticks[0][1]))
      : plotWidth;
  const every =
    scene.ticks.length > 4 && (compact || tickGap < 36)
      ? Math.max(3, Math.ceil(36 / Math.max(tickGap, 1)))
      : 1;
  scene.ticks
    .filter((_, i) => i % every === 0)
    .forEach(([key, at]) =>
      chart.append(
        svg(
          "text",
          { x: x(at), y: top + 16, class: "tick middle" },
          scene.tickLabel(key),
        ),
      ),
    );
  const line = (name) =>
    svg("line", {
      y1: pad.top + header,
      y2: top,
      class: name,
      visibility: "hidden",
    });
  const cursor = line("cursor");
  const marker = line("position");
  // The marker goes behind the legends and labels, which have a halo.
  chart.prepend(marker);
  chart.append(cursor);
  return { chart, x, cursor, marker, pad, width };
}

export function initTimeline(box, tabs, readout) {
  const state = { view: null, tab: "days", at: null, stop: null };
  let drawn;

  function read(at) {
    state.at = at;
    const scene = scenes(state.view)[state.tab];
    drawn.cursor.setAttribute("x1", drawn.x(at));
    drawn.cursor.setAttribute("x2", drawn.x(at));
    drawn.cursor.setAttribute("visibility", "visible");
    readout.textContent = `${scene.readLabel(at)}: ${scene.panels
      .flatMap((panel) => panel.series)
      .map((entry) => `${entry.label} ${thousands(entry.values[at])} ETH`)
      .join(" · ")}`;
  }

  // The timeline's position stays on the chart until it moves; hovering only
  // reads values. A position outside this tab's window has no marker.
  function place() {
    if (!drawn || !state.stop) return;
    const at = scenes(state.view)[state.tab].markerAt(state.stop);
    const shown = at !== null && at >= 0;
    if (shown) {
      drawn.marker.setAttribute("x1", drawn.x(at));
      drawn.marker.setAttribute("x2", drawn.x(at));
    }
    drawn.marker.setAttribute("visibility", shown ? "visible" : "hidden");
  }

  function draw() {
    if (!state.view || !box.clientWidth) return;
    const scene = scenes(state.view)[state.tab];
    drawn = drawScene(scene, box.clientWidth);
    const { chart } = drawn;
    const pick = (event) => {
      const rect = chart.getBoundingClientRect();
      const px = ((event.clientX - rect.left) / rect.width) * drawn.width;
      const fraction =
        (px - drawn.pad.left) / (drawn.x(scene.count - 1) - drawn.pad.left);
      read(Math.round(Math.min(Math.max(fraction, 0), 1) * (scene.count - 1)));
    };
    chart.addEventListener("pointermove", pick);
    chart.addEventListener("pointerdown", pick);
    chart.addEventListener("keydown", (event) => {
      const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
      if (!step) return;
      event.preventDefault();
      read(Math.min(Math.max((state.at ?? 0) + step, 0), scene.count - 1));
    });
    box.replaceChildren(chart);
    place();
    if (state.at !== null) read(state.at);
  }

  function select(tab, focus) {
    state.tab = tab;
    state.at = null;
    readout.textContent = "";
    for (const button of tabs.querySelectorAll("[role=tab]")) {
      const selected = button.dataset.tab === tab;
      button.setAttribute("aria-selected", String(selected));
      button.tabIndex = selected ? 0 : -1;
      if (selected) box.setAttribute("aria-labelledby", button.id);
      if (selected && focus) button.focus();
    }
    draw();
  }

  const buttons = [...tabs.querySelectorAll("[role=tab]")];
  for (const button of buttons) {
    button.addEventListener("click", () => select(button.dataset.tab));
    activate(button, () => select(button.dataset.tab));
  }
  tabs.addEventListener("keydown", (event) => {
    const current = buttons.findIndex((b) => b.dataset.tab === state.tab);
    const next = {
      ArrowLeft: current - 1,
      ArrowRight: current + 1,
      Home: 0,
      End: buttons.length - 1,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    select(buttons[(next + buttons.length) % buttons.length].dataset.tab, true);
  });
  new ResizeObserver(draw).observe(box);
  return {
    show(view) {
      state.view = view;
      draw();
    },
    mark(stop) {
      state.stop = stop;
      place();
    },
  };
}
