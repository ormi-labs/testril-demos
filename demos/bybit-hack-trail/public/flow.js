import { activate, svg } from "./dom.js";
import { assets, fmt } from "./flow-model.js";

const width = 1080;
const height = 660;
const bar = 12;
const top = 168;
const chartHeight = 280;
const columns = {
  cold: 28,
  primary: 214,
  swapper: 430,
  consolidator: 640,
  dispersal: 812,
};
const panel = { x: 910, width: 162 };
const fan = 18;

const ribbonPath = (x1, y1, x2, y2, thickness) => {
  const mid = (x1 + x2) / 2;
  return `M${x1},${y1} C${mid},${y1} ${mid},${y2} ${x2},${y2} L${x2},${y2 + thickness} C${mid},${y2 + thickness} ${mid},${y1 + thickness} ${x1},${y1 + thickness} Z`;
};

function text(parent, x, y, content, className, extra = {}) {
  parent.append(svg("text", { x, y, class: className, ...extra }, content));
}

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
  const holderY = stackEnd + 78;
  const [primaryHigh, consolidatorOut, laterHigh] = [
    px(toDispersal.primary),
    px(toDispersal.consolidator),
    px(toDispersal.later),
  ];
  const { cold, primary, swapper, consolidator, dispersal } = columns;

  const chart = svg("svg", {
    viewBox: `0 0 ${width} ${height}`,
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

  // 1 Takeover, its own step before the theft.
  const takeover = svg("g", {
    class: "node takeover",
    "data-id": "takeover",
    tabindex: 0,
    role: "button",
    "aria-label": "Takeover of Bybit Cold Wallet 1",
  });
  takeover.append(
    svg("rect", {
      x: 8,
      y: 8,
      width: 292,
      height: 78,
      rx: 8,
      class: "takeover-box",
    }),
  );
  text(takeover, 20, 28, "1 Takeover", "stage");
  text(takeover, 20, 48, "Safe web UI hacked", "label name");
  text(takeover, 20, 66, "Signers gave away control", "label small");
  const pickTakeover = () => select("takeover");
  activate(takeover, pickTakeover);
  takeover.addEventListener("click", pickTakeover);
  notes.append(
    svg("path", {
      d: `M22,86 L22,124`,
      class: "takeover-arrow",
    }),
    svg("path", { d: "M17,118 L22,128 L27,118 Z", class: "takeover-head" }),
  );

  for (const asset of assets)
    flow(asset, cold + bar, slot[asset], primary, slot[asset], high[asset]);

  // The 400,000 ETH leaves the Primary Receiver along the top and never
  // enters the conversion column's token flows. Label it as not converted.
  flow("ETH", primary + bar, top, dispersal, top, primaryHigh);
  flow("stETH", primary + bar, slot.stETH, swapper, slot.stETH, high.stETH);
  flow("mETH", primary + bar, slot.mETH, swapper, slot.mETH, high.mETH);
  flow("cmETH", primary + bar, slot.cmETH, swapper, holderY, high.cmETH);

  let from = slot.stETH;
  let into = slot.stETH;
  venues.forEach((venue, index) => {
    const gradient = svg("linearGradient", {
      id: `venue-${venue.id}`,
      gradientUnits: "userSpaceOnUse",
      x1: swapper + bar,
      x2: consolidator,
    });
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
    from += venueHigh[index];
    into += venueHigh[index] + fan;
  });

  const consolidatorHigh = into - slot.stETH - fan;
  const recoveredY = holderY + 36;
  flow("cmETH", swapper + bar, holderY, consolidator, recoveredY, high.cmETH);
  flow(
    "recovered",
    consolidator + bar,
    recoveredY,
    consolidator + 78,
    recoveredY,
    high.cmETH,
  );

  // 90,000 ETH from the consolidator joins the dispersal wallets.
  const consolidatorBand = slot.stETH;
  flow(
    "ETH",
    consolidator + bar,
    consolidatorBand,
    dispersal,
    top + primaryHigh,
    consolidatorOut,
  );

  // The rest left the consolidator on 3 Mar and did not return to the 49 wallets.
  const laterY = consolidatorBand + consolidatorOut + 58;
  const laterX = consolidator + 92;
  ribbons.append(
    svg("path", {
      d: `M${consolidator + bar},${consolidatorBand + consolidatorOut} L${consolidator + bar + 28},${consolidatorBand + consolidatorOut} L${consolidator + bar + 28},${laterY} L${laterX},${laterY} L${laterX},${laterY + laterHigh} L${consolidator + bar + 28 + laterHigh},${laterY + laterHigh} L${consolidator + bar + 28 + laterHigh},${consolidatorBand + consolidatorOut + laterHigh} L${consolidator + bar},${consolidatorBand + consolidatorOut + laterHigh} Z`,
      class: "ribbon asset-ETH",
    }),
  );

  const mid = (a, b) => (a + b) / 2;
  text(
    notes,
    mid(primary + bar, dispersal),
    top + primaryHigh / 2 + 5,
    `${fmt(toDispersal.primary)} ETH to ${view.dispersalSummary.fromPrimaryReceiver} wallets · not converted`,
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
    slot.stETH + high.stETH / 2 + 4,
    `stETH ${fmt(amounts.stETH)}`,
    "label inside",
    { "text-anchor": "middle" },
  );

  // Thin token bands are named below the theft stack, clear of the ribbons.
  [
    ["mETH", cold + 8],
    ["cmETH", cold + 78],
  ].forEach(([asset, x], index) => {
    const labelY = stackEnd + 22 + index * 16;
    notes.append(
      svg("line", {
        x1: x + 16,
        x2: x + 16,
        y1: slot[asset] + high[asset],
        y2: labelY - 11,
        class: "leader",
      }),
    );
    text(notes, x, labelY, `${asset} ${fmt(amounts[asset])}`, "label small");
  });

  text(
    notes,
    mid(consolidator + bar, dispersal),
    top + primaryHigh + consolidatorOut / 2 + 4,
    `${fmt(toDispersal.consolidator)} ETH to ${view.dispersalSummary.fromSwapConsolidator} wallets`,
    "label inside",
    { "text-anchor": "middle" },
  );

  const stages = [
    ["2 Theft", cold],
    ["", primary],
    ["3 Conversion & recovery", swapper],
    ["4 Dispersal", dispersal],
    ["5 Laundering", panel.x + 8],
  ];
  for (const [title, x] of stages)
    if (title)
      text(notes, title === "2 Theft" ? x + 16 : x, 112, title, "stage");

  const node = (id, x, y, heightPx, segments, label, position) => {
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
        height: heightPx + 8,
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
    const belowLeft = position === "below-left";
    const beside = position === "right";
    const [labelX, labelY] =
      position === "above"
        ? [x, y - 32]
        : belowLeft
          ? [x - 6, y + heightPx + 18]
          : beside
            ? [x + bar + 8, y + heightPx / 2 - 4]
            : [x, y + heightPx + 18];
    const anchor = belowLeft ? { "text-anchor": "end" } : {};
    text(group, labelX, labelY, label[0], "label name", anchor);
    if (label[1])
      text(group, labelX, labelY + 15, label[1], "label small", anchor);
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
    [view.wallets[0].label, `${fmt(model.total)} ETH and tokens`],
    "above",
  );
  node(
    "exp1",
    primary,
    top,
    stackEnd - top,
    bundle,
    [view.wallets[1].label, "in the theft block"],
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
    [view.wallets[2].label, `${fmt(model.swapped)} stETH and mETH`],
    "below",
  );

  // Venue names sit under the DEX Swapper, off the ribbons.
  venues.forEach((venue, index) => {
    text(
      notes,
      swapper,
      slot.stETH + swapperHigh + 52 + index * 15,
      `${venue.label} ${fmt(venue.size)} ${venue.symbol}`,
      "label small",
    );
  });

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
    Math.max(consolidatorHigh, 8),
    [["ETH", Math.max(consolidatorHigh, 8)]],
    [view.wallets[4].label, `${fmt(model.ethToConsolidator)} ETH`],
    "below",
  );
  node(
    "recovered",
    consolidator,
    recoveredY,
    high.cmETH,
    [["recovered", high.cmETH]],
    ["Recovered by mETH Protocol", `${fmt(model.recovered)} cmETH recovered`],
    "below",
  );

  const laterNode = svg("g", {
    class: "node",
    "data-id": "exp5",
    tabindex: 0,
    role: "button",
    "aria-label": "ETH sent on by the Swap Consolidator on 3 Mar",
  });
  laterNode.append(
    svg("rect", {
      x: laterX,
      y: laterY,
      width: bar,
      height: Math.max(laterHigh, 6),
      class: "bar asset-ETH",
    }),
  );
  text(
    laterNode,
    laterX,
    laterY + Math.max(laterHigh, 6) + 16,
    `${fmt(toDispersal.later)} ETH sent on`,
    "label name",
  );
  text(
    laterNode,
    laterX,
    laterY + Math.max(laterHigh, 6) + 31,
    "3 Mar, not to the 49",
    "label small",
  );
  const laterGo = () => select("exp5");
  activate(laterNode, laterGo);
  laterNode.addEventListener("click", laterGo);
  nodes.append(laterNode);

  node(
    "dispersal",
    dispersal,
    top,
    primaryHigh + consolidatorOut,
    [["ETH", primaryHigh + consolidatorOut]],
    [
      `${view.dispersalSummary.wallets} dispersal wallets`,
      `${fmt(toDispersal.primary + toDispersal.consolidator)} ETH`,
    ],
    "above",
  );

  chart.prepend(takeover);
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
