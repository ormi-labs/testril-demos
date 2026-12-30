import { element } from "./dom.js";
import { assets, fmt } from "./flow-model.js";

// The same story for narrow screens: one stage after another, each bar as
// wide as its amount is of the whole theft.
export function drawStack(model, view, select) {
  const share = (eth) => `${Math.max((eth / model.total) * 100, 0.8)}%`;
  const box = element("div", undefined, "stack");

  const row = (id, name, amount, segments, caption) => {
    const button = element("button", undefined, "stack-row");
    button.type = "button";
    button.dataset.id = id;
    const track = element("span", undefined, "track");
    for (const [key, asset, eth] of segments) {
      const part = element("span", undefined, `asset-${asset}`);
      part.dataset.segment = `${id}-${key}`;
      part.style.width = share(eth);
      track.append(part);
    }
    button.append(
      element("strong", name),
      element("span", amount, "amount"),
      track,
    );
    if (caption) button.append(element("span", caption, "caption"));
    button.addEventListener("click", () => select(id));
    return button;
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
    row("cold1", label("cold1"), `${fmt(model.total)} ETH and tokens`, theft),
    row(
      "exp1",
      label("exp1"),
      "in the theft block",
      theft,
      assets.map((a) => `${a} ${fmt(model.amounts[a])}`).join(" · "),
    ),
  );
  stage(
    "3 Conversion & recovery",
    row(
      "exp2",
      label("exp2"),
      `${fmt(model.swapped)} stETH and mETH`,
      model.venues.map((v) => [v.id, v.symbol, v.size]),
      model.venues
        .map((v) => `${v.label} ${fmt(v.size)} ${v.symbol}`)
        .join(" · "),
    ),
    row("exp5", label("exp5"), `${fmt(model.ethToConsolidator)} ETH`, [
      ["ETH", "ETH", model.ethToConsolidator],
    ]),
    row("exp4", label("exp4"), `${fmt(model.amounts.cmETH)} cmETH`, [
      ["cmETH", "cmETH", model.amounts.cmETH],
    ]),
    row(
      "recovered",
      "Recovered by mETH Protocol",
      `${fmt(model.recovered)} cmETH`,
      [["recovered", "recovered", model.recovered]],
    ),
  );
  const { toDispersal: sent } = model;
  stage(
    "4 Dispersal",
    row(
      "dispersal",
      `${view.dispersalSummary.wallets} dispersal wallets`,
      `${fmt(sent.primary + sent.consolidator)} ETH`,
      [["ETH", "ETH", sent.primary + sent.consolidator]],
      `${view.dispersalSummary.fromPrimaryReceiver} × 10,000 from the Primary Receiver · ${view.dispersalSummary.fromSwapConsolidator} × 10,000 from the Swap Consolidator`,
    ),
    row(
      "exp5",
      "Sent on by the Swap Consolidator, 3 Mar",
      `${fmt(sent.later)} ETH`,
      [["ETH", "ETH", sent.later]],
      "Not to the 49 dispersal wallets",
    ),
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
  stage("5 Laundering", outcome);
  return box;
}
