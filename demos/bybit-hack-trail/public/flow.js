import { activate, svg } from "./dom.js";
import { assets, fmt, short } from "./flow-model.js";

const width = 1080;
const height = 656;
const bar = 12;
const top = 176;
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
  const node = svg("text", { x, y, class: className, ...extra }, content);
  parent.append(node);
  return node;
}

// An address under a wallet name: its own link, beside the wallet's button.
function addressLink(parent, x, y, href, content, anchor = {}) {
  const link = svg("a", {
    href,
    class: "address",
    ...(href.startsWith("https:") && {
      target: "_blank",
      rel: "noopener noreferrer",
    }),
  });
  text(link, x, y, content, "label small", anchor);
  parent.append(link);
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
  const holderY = stackEnd + 98;
  const [primaryHigh, consolidatorOut, laterHigh] = [
    px(toDispersal.primary),
    px(toDispersal.consolidator),
    px(toDispersal.later),
  ];
  const { cold, primary, swapper, consolidator, dispersal } = columns;

  // What the timeline moves: each entry is a progress key and a function that
  // redraws one part for that key's value, from 0 (not yet) to 1 (all of it).
  const live = [];
  const follow = (key, update) => live.push([key, update]);
  const dim = (key, parts) =>
    follow(key, (level) =>
      parts.forEach((part) => part.classList.toggle("unreached", level <= 0)),
    );

  const chart = svg("svg", {
    viewBox: `0 0 ${width} ${height}`,
    role: "group",
    "aria-label": "Flow of the stolen funds, drawn to scale",
  });
  const defs = svg("defs");
  const ribbons = svg("g", { class: "ribbons" });
  const nodes = svg("g");
  const notes = svg("g");
  const addresses = svg("g", { class: "wallet-addresses" });
  chart.append(defs, ribbons, notes, nodes, addresses);

  // A ribbon is as thick as the share of it that has moved. A faint copy of
  // the whole ribbon shows where the rest will go.
  const flow = (key, asset, x1, y1, x2, y2, thickness, fill, name) => {
    const attributes = {
      d: ribbonPath(x1, y1, x2, y2, thickness),
      class: fill ? "ribbon" : `ribbon asset-${asset}`,
      ...(fill && { fill }),
    };
    const ghost = svg("path", {
      ...attributes,
      class: `${attributes.class} ghost`,
    });
    const moved = svg("path", {
      ...attributes,
      ...(name && { "data-flow": name }),
    });
    ribbons.append(ghost, moved);
    follow(key, (level) => {
      moved.setAttribute("d", ribbonPath(x1, y1, x2, y2, thickness * level));
      ghost.classList.toggle("done", level >= 1);
    });
  };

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
      height: 72,
      rx: 8,
      class: "takeover-box",
    }),
  );
  text(takeover, 20, 28, "1 Takeover", "stage");
  text(takeover, 20, 46, "Safe web UI hacked", "label name");
  text(takeover, 20, 62, "Signers gave away control", "label small");
  const pickTakeover = () => select("takeover");
  activate(takeover, pickTakeover);
  takeover.addEventListener("click", pickTakeover);
  notes.append(
    svg("path", {
      d: `M22,80 L22,${top - 66}`,
      class: "takeover-arrow",
    }),
    svg("path", {
      d: `M17,${top - 72} L22,${top - 62} L27,${top - 72} Z`,
      class: "takeover-head",
    }),
  );

  for (const asset of assets)
    flow(
      "theft",
      asset,
      cold + bar,
      slot[asset],
      primary,
      slot[asset],
      high[asset],
    );

  // The 400,000 ETH leaves the Primary Receiver along the top and never
  // enters the conversion column's token flows. Label it as not converted.
  flow("primary", "ETH", primary + bar, top, dispersal, top, primaryHigh);
  flow(
    "stETH",
    "stETH",
    primary + bar,
    slot.stETH,
    swapper,
    slot.stETH,
    high.stETH,
  );
  flow("mETH", "mETH", primary + bar, slot.mETH, swapper, slot.mETH, high.mETH);
  flow(
    "holder",
    "cmETH",
    primary + bar,
    slot.cmETH,
    swapper,
    holderY,
    high.cmETH,
  );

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
      `venue-${venue.id}`,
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
  flow(
    "cmeth",
    "cmETH",
    swapper + bar,
    holderY,
    consolidator,
    recoveredY,
    high.cmETH,
  );
  flow(
    "cmeth",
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
    "consolidator",
    "ETH",
    consolidator + bar,
    consolidatorBand,
    dispersal,
    top + primaryHigh,
    consolidatorOut,
  );

  // The rest left the consolidator on 3 Mar and did not return to the 49
  // wallets. It leaves to the right, above the consolidator's own labels.
  const laterBottom = consolidatorBand + consolidatorOut;
  const laterY = laterBottom + 20;
  const laterX = consolidator + bar + 56;
  flow(
    "later",
    "ETH",
    consolidator + bar,
    laterBottom,
    laterX,
    laterY,
    laterHigh,
    undefined,
    "later",
  );

  const mid = (a, b) => (a + b) / 2;
  const centered = { "text-anchor": "middle" };
  dim("primary", [
    text(
      notes,
      mid(primary + bar, dispersal),
      top + primaryHigh / 2 + 5,
      `${fmt(toDispersal.primary)} ETH to ${view.dispersalSummary.fromPrimaryReceiver} wallets · not converted`,
      "label inside",
      centered,
    ),
  ]);
  const theftLabels = [
    text(
      notes,
      mid(cold + bar, primary),
      slot.ETH + high.ETH / 2 + 5,
      `ETH ${fmt(amounts.ETH)}`,
      "label inside",
      centered,
    ),
    text(
      notes,
      mid(cold + bar, primary),
      slot.stETH + high.stETH / 2 + 4,
      `stETH ${fmt(amounts.stETH)}`,
      "label inside",
      centered,
    ),
  ];

  // Thin token bands are named below the theft stack, clear of the ribbons.
  [
    ["mETH", cold + 8],
    ["cmETH", cold + 78],
  ].forEach(([asset, x], index) => {
    const labelY = stackEnd + 22 + index * 16;
    const leader = svg("line", {
      x1: x + 16,
      x2: x + 16,
      y1: slot[asset] + high[asset],
      y2: labelY - 11,
      class: "leader",
    });
    notes.append(leader);
    theftLabels.push(
      leader,
      text(notes, x, labelY, `${asset} ${fmt(amounts[asset])}`, "label small"),
    );
  });
  dim("theft", theftLabels);

  dim("consolidator", [
    text(
      notes,
      mid(consolidator + bar, dispersal),
      top + primaryHigh + consolidatorOut / 2 + 4,
      `${fmt(toDispersal.consolidator)} ETH to ${view.dispersalSummary.fromSwapConsolidator} wallets`,
      "label inside",
      centered,
    ),
  ]);

  const stages = [
    ["2 Theft", cold],
    ["", primary],
    ["3 Conversion & recovery", swapper],
    ["4 Dispersal", dispersal],
    ["5 Laundering", panel.x + 8],
  ];
  for (const [title, x] of stages)
    if (title)
      text(notes, title === "2 Theft" ? x + 16 : x, 102, title, "stage");

  // A wallet or bar. The timeline fades it until its money has arrived and,
  // for a bar that holds a share of its amount, grows it.
  const node = ({ id, x, y, size, segments, label, position, key, grows }) => {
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
        height: size + 8,
        class: "hit",
      }),
    );
    const bars = [];
    let at = y;
    for (const [asset, high] of segments) {
      const attributes = { x, y: at, width: bar, height: high };
      if (grows)
        group.append(svg("rect", { ...attributes, class: "bar ghost" }));
      const rect = svg("rect", {
        ...attributes,
        class: `bar asset-${asset}`,
        "data-segment": `${id}-${asset}`,
      });
      group.append(rect);
      bars.push([rect, high]);
      at += high;
    }
    const belowLeft = position === "below-left";
    const beside = position === "right";
    const [labelX, labelY] =
      position === "above"
        ? [x, y - 46]
        : belowLeft
          ? [x - 6, y + size + 18]
          : beside
            ? [x + bar + 8, y + size / 2 - 4]
            : [x, y + size + 18];
    const anchor = belowLeft ? { "text-anchor": "end" } : {};
    text(group, labelX, labelY, label[0], "label name", anchor);
    if (label[1])
      text(group, labelX, labelY + 15, label[1], "label small", anchor);
    if (label[2])
      addressLink(
        addresses,
        labelX,
        labelY + 29,
        label[2].href,
        label[2].text,
        anchor,
      );
    const go = () => select(id);
    activate(group, go);
    group.addEventListener("click", go);
    nodes.append(group);
    if (key) {
      dim(key, [group]);
      if (grows)
        follow(key, (level) => {
          let from = y;
          for (const [rect, high] of bars) {
            rect.setAttribute("y", from);
            rect.setAttribute("height", high * level);
            from += high * level;
          }
          group
            .querySelectorAll(".ghost")
            .forEach((ghost) => ghost.classList.toggle("done", level >= 1));
        });
    }
  };
  const etherscan = (wallet) => ({
    href: `https://etherscan.io/address/${wallet.address}`,
    text: short(wallet.address),
  });

  const bundle = assets.map((asset) => [asset, high[asset]]);
  node({
    id: "cold1",
    x: cold,
    y: top,
    size: stackEnd - top,
    segments: bundle,
    label: [
      view.wallets[0].label,
      `${fmt(model.total)} ETH and tokens`,
      etherscan(view.wallets[0]),
    ],
    position: "above",
  });
  node({
    id: "exp1",
    x: primary,
    y: top,
    size: stackEnd - top,
    segments: bundle,
    label: [
      view.wallets[1].label,
      "in the theft block",
      etherscan(view.wallets[1]),
    ],
    position: "above",
    key: "theft",
  });
  node({
    id: "exp2",
    x: swapper,
    y: slot.stETH,
    size: swapperHigh,
    segments: [
      ["stETH", high.stETH],
      ["mETH", high.mETH],
    ],
    label: [
      view.wallets[2].label,
      `${fmt(model.swapped)} stETH and mETH`,
      etherscan(view.wallets[2]),
    ],
    position: "below",
    key: "swapper",
  });

  // Venue names sit under the DEX Swapper, off the ribbons.
  venues.forEach((venue, index) =>
    dim(`venue-${venue.id}`, [
      text(
        notes,
        swapper,
        slot.stETH + swapperHigh + 66 + index * 15,
        `${venue.label} ${fmt(venue.size)} ${venue.symbol}`,
        "label small",
      ),
    ]),
  );

  node({
    id: "exp4",
    x: swapper,
    y: holderY,
    size: high.cmETH,
    segments: [["cmETH", high.cmETH]],
    label: [
      view.wallets[3].label,
      `${fmt(amounts.cmETH)} cmETH`,
      etherscan(view.wallets[3]),
    ],
    position: "below",
    key: "holder",
  });
  node({
    id: "exp5",
    x: consolidator,
    y: slot.stETH,
    size: Math.max(consolidatorHigh, 8),
    segments: [["ETH", Math.max(consolidatorHigh, 8)]],
    label: [
      view.wallets[4].label,
      `${fmt(model.ethToConsolidator)} ETH`,
      etherscan(view.wallets[4]),
    ],
    position: "below",
    key: "funded",
    grows: true,
  });
  node({
    id: "recovered",
    x: consolidator,
    y: recoveredY,
    size: high.cmETH,
    segments: [["recovered", high.cmETH]],
    label: [
      "Recovered by mETH Protocol",
      `${fmt(model.recovered)} cmETH recovered`,
    ],
    position: "below",
    key: "cmeth",
  });

  const laterNode = svg("g", {
    class: "node",
    "data-id": "exp5",
    tabindex: 0,
    role: "button",
    "aria-label": "ETH sent on by the Swap Consolidator on 3 Mar",
  });
  const laterSize = Math.max(laterHigh, 6);
  const laterBars = [
    svg("rect", {
      x: laterX,
      y: laterY,
      width: bar,
      height: laterSize,
      class: "bar ghost",
    }),
    svg("rect", {
      x: laterX,
      y: laterY,
      width: bar,
      height: laterSize,
      class: "bar asset-ETH",
    }),
  ];
  laterNode.append(...laterBars);
  const laterLabelY = laterY + laterSize / 2 - 4;
  text(
    laterNode,
    laterX + bar + 8,
    laterLabelY,
    `${fmt(toDispersal.later)} ETH sent on`,
    "label name",
  );
  text(
    laterNode,
    laterX + bar + 8,
    laterLabelY + 15,
    "3 Mar, not to the 49",
    "label small",
  );
  const laterGo = () => select("exp5");
  activate(laterNode, laterGo);
  laterNode.addEventListener("click", laterGo);
  nodes.append(laterNode);
  dim("later", [laterNode]);
  follow("later", (level) => {
    laterBars[1].setAttribute("height", laterSize * level);
    laterBars[0].classList.toggle("done", level >= 1);
  });

  node({
    id: "dispersal",
    x: dispersal,
    y: top,
    size: primaryHigh + consolidatorOut,
    segments: [["ETH", primaryHigh + consolidatorOut]],
    label: [
      `${view.dispersalSummary.wallets} dispersal wallets`,
      `${fmt(toDispersal.primary + toDispersal.consolidator)} ETH`,
      { href: "#dispersal-addresses", text: "Addresses below" },
    ],
    position: "above",
    key: "dispersed",
    grows: true,
  });

  chart.prepend(takeover);
  const outcome = drawOutcome(chart, model, select);
  follow("report", (level) =>
    outcome.classList.toggle("unreached", level <= 0),
  );
  return {
    element: chart,
    update: (progress) =>
      live.forEach(([key, update]) => update(progress[key])),
  };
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
  return group;
}
