import { activate, svg } from "./dom.js";
import { assets, fmt } from "./flow-model.js";

const width = 980;
const bar = 12;
const top = 74;
const chartHeight = 300;
const columns = [8, 140, 300, 520, 700];
const panel = { x: 790, width: 190 };
const fan = 26;

const ribbonPath = (x1, y1, x2, y2, thickness) => {
  const mid = (x1 + x2) / 2;
  return `M${x1},${y1} C${mid},${y1} ${mid},${y2} ${x2},${y2} L${x2},${y2 + thickness} C${mid},${y2 + thickness} ${mid},${y1 + thickness} ${x1},${y1 + thickness} Z`;
};

function text(parent, x, y, content, className, extra = {}) {
  parent.append(svg("text", { x, y, class: className, ...extra }, content));
}

// Wrap a long sentence into short lines for an SVG note.
function lines(sentence, limit) {
  const result = [];
  for (const word of sentence.split(" ")) {
    const last = result.at(-1);
    if (last && last.length + word.length < limit)
      result[result.length - 1] += ` ${word}`;
    else result.push(word);
  }
  return result;
}

// Left to right, to scale: one pixel height per ETH for every bar and ribbon.
export function drawFlow(model, view, select) {
  const unit = chartHeight / model.total;
  const px = (eth) => Math.max(eth * unit, 2);
  const { amounts, venues, toDispersal } = model;
  const high = Object.fromEntries(
    assets.map((asset) => [asset, px(amounts[asset])]),
  );
  const slot = {};
  let cursor = top;
  for (const asset of assets) {
    slot[asset] = cursor;
    cursor += high[asset];
  }
  const stackEnd = cursor;
  const swapperHigh = high.stETH + high.mETH;
  const venueHigh = venues.map((venue) => px(venue.size));
  const holderY = slot.cmETH + 60;
  const consolidatorHigh =
    venueHigh.reduce((sum, value) => sum + value, 0) +
    fan * (venues.length - 1);
  const [primaryHigh, consolidatorOut, laterHigh] = [
    px(toDispersal.primary),
    px(toDispersal.consolidator),
    px(toDispersal.later),
  ];
  const [cold, primary, swapper, consolidator, dispersal] = columns;

  const chart = svg("svg", {
    viewBox: `0 0 ${width} 540`,
    role: "group",
    "aria-label": "Flow of the stolen funds, drawn to scale",
  });
  const defs = svg("defs");
  const ribbons = svg("g", { class: "ribbons" });
  const nodes = svg("g");
  const notes = svg("g");
  chart.append(defs, ribbons, notes, nodes);

  const flow = (asset, x1, y1, x2, y2, thickness, fill) =>
    ribbons.append(
      svg("path", {
        d: ribbonPath(x1, y1, x2, y2, thickness),
        class: fill ? "ribbon" : `ribbon asset-${asset}`,
        ...(fill && { fill }),
      }),
    );

  for (const asset of assets)
    flow(asset, cold + bar, slot[asset], primary, slot[asset], high[asset]);
  flow("ETH", primary + bar, top, dispersal, top, primaryHigh);
  flow("stETH", primary + bar, slot.stETH, swapper, slot.stETH, high.stETH);
  flow("mETH", primary + bar, slot.mETH, swapper, slot.mETH, high.mETH);
  flow("cmETH", primary + bar, slot.cmETH, swapper, holderY, high.cmETH);

  let from = slot.stETH;
  let into = slot.stETH;
  venues.forEach((venue, index) => {
    const gradient = svg("linearGradient", { id: `venue-${venue.id}` });
    gradient.append(
      svg("stop", { offset: 0, class: `stop-${venue.symbol}` }),
      svg("stop", { offset: 1, class: "stop-ETH" }),
    );
    defs.append(gradient);
    flow(
      venue.symbol,
      swapper + bar,
      from,
      consolidator,
      into,
      venueHigh[index],
      `url(#venue-${venue.id})`,
    );
    text(
      notes,
      consolidator - 8,
      (from + into) / 2 - 6,
      `${venue.label} ${fmt(venue.size)} ${venue.symbol}`,
      "label small",
      { "text-anchor": "end" },
    );
    from += venueHigh[index];
    into += venueHigh[index] + fan;
  });
  const recoveredY = holderY + 50;
  flow(
    "recovered",
    swapper + bar,
    holderY,
    consolidator,
    recoveredY,
    high.cmETH,
  );
  flow(
    "ETH",
    consolidator + bar,
    slot.stETH,
    dispersal,
    top + primaryHigh,
    consolidatorOut,
  );
  flow(
    "ETH",
    consolidator + bar,
    slot.stETH + consolidatorOut,
    dispersal,
    top + primaryHigh + consolidatorOut,
    laterHigh,
  );

  const mid = (a, b) => (a + b) / 2;
  text(
    notes,
    mid(primary, dispersal),
    top + primaryHigh / 2 + 5,
    `${fmt(toDispersal.primary)} ETH to ${view.dispersalSummary.fromPrimaryReceiver} wallets`,
    "label inside",
    { "text-anchor": "middle" },
  );
  text(
    notes,
    mid(cold + bar, primary),
    slot.ETH + high.ETH / 2 + 5,
    `ETH ${fmt(amounts.ETH)}`,
    "label inside",
    { "text-anchor": "middle" },
  );
  text(
    notes,
    mid(cold + bar, primary),
    slot.stETH + high.stETH / 2 + 5,
    `stETH ${fmt(amounts.stETH)}`,
    "label inside",
    { "text-anchor": "middle" },
  );
  [
    ["mETH", 56, 24],
    ["cmETH", 100, 24],
  ].forEach(([asset, x, offset], index) => {
    const labelY = stackEnd + 18 + index * 18;
    notes.append(
      svg("line", {
        x1: x,
        x2: x,
        y1: slot[asset] + high[asset],
        y2: labelY - 10,
        class: "leader",
      }),
    );
    text(
      notes,
      offset,
      labelY,
      `${asset} ${fmt(amounts[asset])}`,
      "label small",
    );
  });
  text(
    notes,
    mid(consolidator + bar, dispersal),
    top + primaryHigh + consolidatorOut / 2 + 5,
    `${view.dispersalSummary.fromSwapConsolidator} wallets`,
    "label inside",
    { "text-anchor": "middle" },
  );
  text(
    notes,
    dispersal - 6,
    slot.stETH + consolidatorOut + laterHigh + 18,
    `${fmt(toDispersal.later)} ETH, 3 Mar`,
    "label small",
    { "text-anchor": "end" },
  );

  const stages = [
    ["1 Takeover", cold],
    ["2 Theft", primary],
    ["3 Conversion & recovery", swapper],
    ["4 Dispersal", dispersal],
    ["5 Laundering", panel.x],
  ];
  for (const [title, x] of stages) text(notes, x, 18, title, "stage");
  lines(model.takeoverNote, 44).forEach((line, index) =>
    text(notes, cold, 445 + index * 16, line, "label small"),
  );

  const node = (id, x, y, height, segments, label, position) => {
    const group = svg("g", {
      class: "node",
      "data-id": id,
      tabindex: 0,
      role: "button",
      "aria-label": label[0],
    });
    group.append(
      svg("rect", {
        x: x - 4,
        y: y - 4,
        width: bar + 8,
        height: height + 8,
        class: "hit",
      }),
    );
    let at = y;
    for (const [asset, size] of segments) {
      group.append(
        svg("rect", {
          x,
          y: at,
          width: bar,
          height: size,
          class: `bar asset-${asset}`,
          "data-segment": `${id}-${asset}`,
        }),
      );
      at += size;
    }
    const [labelX, labelY] =
      position === "above" ? [x, y - 30] : [x, y + height + 18];
    text(group, labelX, labelY, label[0], "label name");
    text(group, labelX, labelY + 15, label[1], "label small");
    const go = () => select(id);
    activate(group, go);
    group.addEventListener("click", go);
    nodes.append(group);
  };
  const bundle = assets.map((asset) => [asset, high[asset]]);
  node(
    "cold1",
    cold,
    top,
    stackEnd - top,
    bundle,
    [view.wallets[0].label, `${fmt(model.total)} ETH in all`],
    "above",
  );
  node(
    "exp1",
    primary,
    top,
    stackEnd - top,
    bundle,
    [view.wallets[1].label, "same block"],
    "above",
  );
  node(
    "exp2",
    swapper,
    slot.stETH,
    swapperHigh,
    [
      ["stETH", high.stETH],
      ["mETH", high.mETH],
    ],
    [view.wallets[2].label, `${fmt(model.swapped)} in all`],
    "below",
  );
  node(
    "exp4",
    swapper,
    holderY,
    high.cmETH,
    [["cmETH", high.cmETH]],
    [view.wallets[3].label, `${fmt(amounts.cmETH)} cmETH`],
    "below",
  );
  node(
    "exp5",
    consolidator,
    slot.stETH,
    consolidatorHigh,
    [["ETH", consolidatorHigh]],
    [view.wallets[4].label, `${fmt(model.ethToConsolidator)} ETH`],
    "below",
  );
  node(
    "recovered",
    consolidator,
    recoveredY,
    high.cmETH,
    [["recovered", high.cmETH]],
    ["Recovered by mETH Protocol", ""],
    "below",
  );
  node(
    "dispersal",
    dispersal,
    top,
    primaryHigh + consolidatorOut + laterHigh,
    [["ETH", primaryHigh + consolidatorOut + laterHigh]],
    [
      `${view.dispersalSummary.wallets} dispersal wallets`,
      `${fmt(toDispersal.primary + toDispersal.consolidator)} ETH`,
    ],
    "above",
  );

  drawOutcome(chart, model, select);
  return chart;
}

function drawOutcome(chart, model, select) {
  const { laundering } = model;
  const group = svg("g", {
    class: "outcome",
    "data-id": "outcome",
    tabindex: 0,
    role: "button",
    "aria-label": "Laundering outcome, as reported",
  });
  group.append(
    svg("rect", {
      x: panel.x,
      y: top - 6,
      width: panel.width,
      height: 330,
      rx: 8,
      class: "outcome-box",
    }),
  );
  group.append(
    svg("rect", {
      x: panel.x + 10,
      y: top + 4,
      width: 112,
      height: 20,
      rx: 10,
      class: "badge",
    }),
  );
  text(group, panel.x + 20, top + 18, "Bybit CEO, 4 Mar", "badge-text");
  const cards = [
    [
      `~${laundering.bitcoinShare}%`,
      "to bitcoin",
      `${laundering.bitcoinWallets.toLocaleString("en-US")} wallets, mostly THORChain`,
    ],
    [`~${laundering.untraceableShare}%`, "untraceable", ""],
    [`~${laundering.frozenShare}%`, "frozen", ""],
  ];
  cards.forEach(([figure, name, note], index) => {
    const y = top + 34 + index * 98;
    group.append(
      svg("rect", {
        x: panel.x + 10,
        y,
        width: panel.width - 20,
        height: 78,
        rx: 6,
        class: "card",
      }),
    );
    text(group, panel.x + 20, y + 32, figure, "figure");
    text(group, panel.x + 20, y + 52, name, "label name");
    note
      .split(", ")
      .forEach((part, row) =>
        text(group, panel.x + 20, y + 68 + row * 13, part, "label small"),
      );
  });
  text(
    group,
    panel.x + 10,
    top + 34 + 3 * 98 + 6,
    "As reported; shares overlap",
    "label small",
  );
  const go = () => select("outcome");
  activate(group, go);
  group.addEventListener("click", go);
  chart.append(group);
}
