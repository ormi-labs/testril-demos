import { element } from "./dom.js";
import { assets, fmt, short } from "./flow-model.js";

// The same story for narrow screens: one stage after another, each bar as
// wide as its amount is of the whole theft.
export function drawStack(model, view, select) {
  const share = (eth) => (eth / model.total) * 100;
  const box = element("div", undefined, "stack");
  // What the timeline moves: a progress key and a function that redraws one
  // row for that key's value, from 0 (not yet) to 1 (all of it).
  const live = [];

  // A row, with its address beneath when it is a wallet. The address is a
  // link, so it cannot sit inside the row's button.
  const row = ({ id, name, amount, segments, caption, key, address }) => {
    const item = element("div", undefined, "stack-item");
    const button = element("button", undefined, "stack-row");
    button.type = "button";
    button.dataset.id = id;
    const track = element("span", undefined, "track");
    const parts = segments.map(([segment, asset, eth, own]) => {
      const part = element("span", undefined, `asset-${asset}`);
      part.dataset.segment = `${id}-${segment}`;
      track.append(part);
      return [part, share(eth), own ?? key];
    });
    button.append(
      element("strong", name),
      element("span", amount, "amount"),
      track,
    );
    if (caption) button.append(element("span", caption, "caption"));
    button.addEventListener("click", () => select(id));
    item.append(button);
    if (address) item.append(address);
    if (key)
      live.push((progress) => {
        item.classList.toggle("unreached", progress[key] <= 0);
        for (const [part, percent, own] of parts) {
          part.style.width = `${Math.max(percent, 0.8) * progress[own]}%`;
          part.style.minWidth = progress[own] > 0 ? "" : "0";
        }
      });
    else
      for (const [part, percent] of parts)
        part.style.width = `${Math.max(percent, 0.8)}%`;
    return item;
  };
  const etherscan = (id) => {
    const { address } = view.wallets.find((wallet) => wallet.id === id);
    const link = element("a", short(address), "address");
    link.href = `https://etherscan.io/address/${address}`;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    return link;
  };
  const stage = (title, ...children) => {
    const section = element("section", undefined, "stage-card");
    section.append(element("h3", title), ...children);
    box.append(section);
  };

  const theft = assets.map((asset) => [asset, asset, model.amounts[asset]]);
  const label = (id) => view.wallets.find((wallet) => wallet.id === id).label;
  const takeover = element("button", undefined, "takeover-card");
  takeover.type = "button";
  takeover.dataset.id = "takeover";
  takeover.append(
    element("strong", "Safe web UI hacked"),
    element("span", "Signers gave away control of Bybit Cold Wallet 1"),
  );
  takeover.addEventListener("click", () => select("takeover"));
  stage("1 Takeover", takeover);
  stage(
    "2 Theft",
    row({
      id: "cold1",
      name: label("cold1"),
      amount: `${fmt(model.total)} ETH and tokens`,
      segments: theft,
      address: etherscan("cold1"),
    }),
    row({
      id: "exp1",
      name: label("exp1"),
      amount: "in the theft block",
      segments: theft,
      caption: assets.map((a) => `${a} ${fmt(model.amounts[a])}`).join(" · "),
      key: "theft",
      address: etherscan("exp1"),
    }),
  );
  stage(
    "3 Conversion & recovery",
    row({
      id: "exp2",
      name: label("exp2"),
      amount: `${fmt(model.swapped)} stETH and mETH`,
      segments: model.venues.map((v) => [
        v.id,
        v.symbol,
        v.size,
        `venue-${v.id}`,
      ]),
      caption: model.venues
        .map((v) => `${v.label} ${fmt(v.size)} ${v.symbol}`)
        .join(" · "),
      key: "swapper",
      address: etherscan("exp2"),
    }),
    row({
      id: "exp5",
      name: label("exp5"),
      amount: `${fmt(model.ethToConsolidator)} ETH`,
      segments: [["ETH", "ETH", model.ethToConsolidator]],
      key: "funded",
      address: etherscan("exp5"),
    }),
    row({
      id: "exp4",
      name: label("exp4"),
      amount: `${fmt(model.amounts.cmETH)} cmETH`,
      segments: [["cmETH", "cmETH", model.amounts.cmETH]],
      key: "holder",
      address: etherscan("exp4"),
    }),
    row({
      id: "recovered",
      name: "Recovered by mETH Protocol",
      amount: `${fmt(model.recovered)} cmETH`,
      segments: [["recovered", "recovered", model.recovered]],
      key: "cmeth",
    }),
  );
  const { toDispersal: sent } = model;
  const list = element("a", "Addresses below", "address");
  list.href = "#dispersal-addresses";
  stage(
    "4 Dispersal",
    row({
      id: "dispersal",
      name: `${view.dispersalSummary.wallets} dispersal wallets`,
      amount: `${fmt(sent.primary + sent.consolidator)} ETH`,
      segments: [["ETH", "ETH", sent.primary + sent.consolidator]],
      caption: `${view.dispersalSummary.fromPrimaryReceiver} × 10,000 from the Primary Receiver · ${view.dispersalSummary.fromSwapConsolidator} × 10,000 from the Swap Consolidator`,
      key: "dispersed",
      address: list,
    }),
    row({
      id: "exp5",
      name: "Sent on by the Swap Consolidator, 3 Mar",
      amount: `${fmt(sent.later)} ETH`,
      segments: [["ETH", "ETH", sent.later]],
      caption: "Not to the 49 dispersal wallets",
      key: "later",
    }),
  );

  const { laundering } = model;
  const outcome = element("button", undefined, "stack-row outcome-card");
  outcome.type = "button";
  outcome.dataset.id = "outcome";
  outcome.append(element("span", "Bybit CEO, 4 Mar", "badge-text"));
  for (const [figure, name, note] of [
    [
      `~${laundering.bitcoinShare}%`,
      "to bitcoin",
      `${laundering.bitcoinWallets.toLocaleString("en-US")} wallets, mostly THORChain`,
    ],
    [`~${laundering.untraceableShare}%`, "untraceable", ""],
    [`~${laundering.frozenShare}%`, "frozen", ""],
  ]) {
    const card = element("span", undefined, "stat");
    card.append(
      element("b", figure),
      element("span", name),
      ...(note ? [element("small", note)] : []),
    );
    outcome.append(card);
  }
  outcome.append(element("small", "As reported; shares overlap"));
  outcome.addEventListener("click", () => select("outcome"));
  live.push((progress) =>
    outcome.classList.toggle("unreached", progress.report <= 0),
  );
  stage("5 Laundering", outcome);
  return {
    element: box,
    update: (progress) => live.forEach((update) => update(progress)),
  };
}
