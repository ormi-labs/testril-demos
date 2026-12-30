import { formatExact, formatWhole } from "../src/report.mjs";
import { etherscan, fbi, methProtocol, sweeper } from "../src/actors.mjs";
import { ethOf } from "./dom.js";

export const assets = ["ETH", "stETH", "mETH", "cmETH"];

export const fmt = (eth) => Math.round(eth).toLocaleString("en-US");
const exact = (wei) => formatExact(BigInt(wei));
const short = (address) => `${address.slice(0, 6)}…${address.slice(-4)}`;

// Everything the flow diagram and its detail strip show, from the view alone.
export function flowModel(view) {
  const { theft, conversion, cmeth, dispersalSummary: summary } = view;
  const amounts = Object.fromEntries(
    assets.map((asset) => [asset, ethOf(theft[asset])]),
  );
  const total = assets.reduce((sum, asset) => sum + amounts[asset], 0);
  const each = Number(summary.eachEth);
  const toDispersal = {
    primary: summary.fromPrimaryReceiver * each,
    consolidator: summary.fromSwapConsolidator * each,
    later: ethOf(summary.consolidatorSentLater),
  };
  const byId = Object.fromEntries(view.wallets.map((w) => [w.id, w]));
  const venues = conversion.venues.map((venue) => ({
    ...venue,
    size: ethOf(venue.amount),
    proceeds: view.outside.venueEthProceeds.find((p) => p.id === venue.id).eth,
  }));
  const laundering = view.outside.laundering;
  return {
    total,
    amounts,
    toDispersal,
    kept: Math.max(amounts.ETH - toDispersal.primary, 0),
    venues,
    swapped:
      ethOf(conversion.toSwapper.stETH) + ethOf(conversion.toSwapper.mETH),
    ethToConsolidator: ethOf(conversion.ethToConsolidator),
    recovered: ethOf(cmeth.recovered),
    laundering,
    takeoverNote: `Takeover, 21 Feb 2025: signers were shown a routine transfer in the Safe web UI and signed away control. ${sweeper.label} ${short(sweeper.address)} then drained the wallet. Per the FBI, the theft is attributed to North Korea (TraderTraitor).`,
    names: Object.fromEntries(view.wallets.map((w) => [w.id, w.label])),
    details: detailsOf(view, byId, summary, laundering),
  };
}

const sourcesOf = (wallet, ...more) => [...wallet.sources, ...more];

function detailsOf(view, byId, summary, laundering) {
  const { theft, conversion, cmeth } = view;
  const [cold, primary, swapper, holder, consolidator] = [
    "cold1",
    "exp1",
    "exp2",
    "exp4",
    "exp5",
  ].map((id) => byId[id]);
  const each = formatWhole(BigInt(summary.eachEth) * 10n ** 18n);
  const venueLines = conversion.venues.map(
    (venue, index) =>
      `${venue.label}: ${exact(venue.amount)} ${venue.symbol} sent, ${view.outside.venueEthProceeds[index].eth} ETH back (Etherscan)`,
  );
  return {
    takeover: {
      title: "Takeover, 21 Feb 2025",
      lines: [
        "Signers were shown a routine transfer in the Safe web UI and signed away control of Bybit Cold Wallet 1.",
        `${sweeper.label} ${short(sweeper.address)} then drained it. Per the FBI, the theft is attributed to North Korea (TraderTraitor).`,
      ],
      sources: [fbi, sweeper.source],
    },
    cold1: {
      title: cold.label,
      lines: [
        cold.address,
        `Lost ${exact(theft.ETH)} ETH, ${exact(theft.stETH)} stETH, ${exact(theft.mETH)} mETH and ${exact(theft.cmETH)} cmETH in block ${theft.block}.`,
        `Takeover: signers were shown a routine transfer in the Safe web UI and signed away control. ${sweeper.label} (${short(sweeper.address)}) then drained the wallet. Per the FBI, the theft is attributed to North Korea (TraderTraitor).`,
      ],
      sources: sourcesOf(cold, sweeper.source, fbi),
    },
    exp1: {
      title: primary.label,
      lines: [
        primary.address,
        `Received everything in block ${theft.block}, then sent ${summary.fromPrimaryReceiver} × ${each} ETH to the dispersal wallets and kept ${exact(summary.primaryReceiverKept)} ETH.`,
        `Sent ${exact(conversion.toSwapper.stETH)} stETH and ${exact(conversion.toSwapper.mETH)} mETH to the DEX Swapper and ${exact(cmeth.stolen)} cmETH to the cmETH Holder.`,
      ],
      sources: sourcesOf(primary),
    },
    exp2: {
      title: swapper.label,
      lines: [swapper.address, ...venueLines],
      sources: sourcesOf(swapper),
    },
    exp5: {
      title: consolidator.label,
      lines: [
        consolidator.address,
        `Its ETH balance peaked at ${exact(conversion.ethToConsolidator)} ETH after the swaps. It then sent ${summary.fromSwapConsolidator} × ${each} ETH to the dispersal wallets. By 4 Mar its balance had fallen by ${exact(summary.consolidatorSentLater)} ETH, after ${view.outside.consolidatorTransfersOn3Mar} transfers on 3 Mar (Etherscan).`,
      ],
      sources: sourcesOf(consolidator),
    },
    exp4: {
      title: holder.label,
      lines: [
        holder.address,
        `Received ${exact(cmeth.stolen)} cmETH. Two failed withdrawals through DelayedWithdraw sent ${exact(cmeth.roundTrips.out)} out and got ${exact(cmeth.roundTrips.in)} back, a net of zero.`,
        `Held ${exact(cmeth.held)} cmETH at the end of 22 Feb.`,
      ],
      sources: sourcesOf(holder),
    },
    recovered: {
      title: "Recovered by mETH Protocol",
      lines: [
        `Withdrawals were paused. ${exact(cmeth.recovered)} cmETH left the cmETH Holder for the zero address and was recovered by mETH Protocol on 22 Feb. Nothing was lost.`,
      ],
      sources: [methProtocol],
    },
    dispersal: {
      title: `${summary.wallets} dispersal wallets`,
      lines: [
        `${summary.fromPrimaryReceiver} from the Primary Receiver and ${summary.fromSwapConsolidator} from the Swap Consolidator, ${each} ETH each. They held ${exact(summary.allAtEnd)} ETH at the end of 4 Mar. Addresses are listed under Addresses & sources.`,
      ],
      sources: [etherscan("Primary Receiver", primary.address)],
    },
    outcome: {
      title: "Laundering outcome, as reported",
      lines: [
        `By 4 Mar, Bybit's CEO said about ${laundering.bitcoinShare}% had been converted to bitcoin across ${laundering.bitcoinWallets.toLocaleString("en-US")} wallets, mostly via THORChain, about ${laundering.untraceableShare}% was untraceable and about ${laundering.frozenShare}% was frozen. The shares overlap.`,
      ],
      sources: [laundering.source],
    },
  };
}
