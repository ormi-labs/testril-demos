import {
  delayedWithdraw,
  outside,
  sweeper,
  tokens,
  poisoningPrefix,
  poisoningReason,
  unsolicited,
  venues,
  walletOfAddress,
  wallets,
  zeroAddress,
  zeroValueReason,
} from "./actors.mjs";
import { dispersal, dispersalWallets } from "./dispersal.mjs";
import {
  blockSeries,
  countStepDowns,
  filled,
  hourSeries,
  largestChange,
} from "./series.mjs";

export { tokens, wallets };

const hourMs = 3600000;
const hourKey = (ms) => new Date(ms).toISOString().slice(0, 13);
const hoursIn = ({ from_time, to_time }) => {
  const hours = [];
  for (let t = Date.parse(from_time); t < Date.parse(to_time); t += hourMs)
    hours.push(hourKey(t));
  return hours;
};

export const heistWindow = {
  from_time: "2025-02-21T14:00:00Z",
  to_time: "2025-02-21T17:00:00Z",
};
export const dispersalWindow = {
  from_time: "2025-02-21T00:00:00Z",
  to_time: "2025-03-05T00:00:00Z",
};
export const tokenWindow = {
  from_time: "2025-02-21T00:00:00Z",
  to_time: "2025-02-23T00:00:00Z",
};
export const heistHours = hoursIn(heistWindow);
export const dispersalHours = hoursIn(dispersalWindow);
export const tokenHours = hoursIn(tokenWindow);
export const transferChunkHours = 12;

const tokenAddresses = tokens.map((token) => token.address);
const symbolOf = new Map(tokens.map((token) => [token.address, token.symbol]));
const addressOfSymbol = Object.fromEntries(
  tokens.map((token) => [token.symbol, token.address]),
);
export const coreOwners = wallets.map((entry) => entry.address);
export const allOwners = [...coreOwners, ...dispersalWallets];
const balanceOwners = coreOwners.slice(0, 4);

export const nativeCore = "native-core-3h";
export const nativeAll = "native-all-12d";
export const tokenBalance = "token-balance-2d";

const transferNames = [
  "transfers-cold-wallet-1",
  "transfers-exploiter-1",
  "transfers-exploiter-2",
  "transfers-exploiter-4",
];

export const binds = [
  {
    name: nativeCore,
    function_slug: "native.balance",
    chain_id: 1,
    params: { owners: coreOwners },
    window: heistWindow,
  },
  {
    name: nativeAll,
    function_slug: "native.balance",
    chain_id: 1,
    params: { owners: allOwners, by: "hour" },
    window: dispersalWindow,
  },
  // erc20.token_balance sums the owners it is given, and its rows carry no
  // owner. One bind per wallet keeps each wallet's balance separate.
  ...balanceOwners.map((wallet, index) => ({
    name: `token-balance-${["cold-wallet-1", "exploiter-1", "exploiter-2", "exploiter-4"][index]}`,
    function_slug: "erc20.token_balance",
    chain_id: 1,
    params: {
      reads: { tokens: tokenAddresses, owners: [wallet] },
      by: "hour",
    },
    window: tokenWindow,
  })),
  ...balanceOwners.map((wallet, index) => ({
    name: transferNames[index],
    function_slug: "erc20.wallet_transfers",
    chain_id: 1,
    params: { wallet, tokens: tokenAddresses },
    window: tokenWindow,
    read: { chunk_hours: transferChunkHours },
  })),
];
export const bindsAt = () => binds;
export const nativeBinds = binds.filter(
  (bind) => bind.function_slug === "native.balance",
);
export const tokenBalanceBinds = binds.filter(
  (bind) => bind.function_slug === "erc20.token_balance",
);
export const transferBinds = binds.filter(
  (bind) => bind.function_slug === "erc20.wallet_transfers",
);

const unit = 10n ** 18n;
const group = (digits) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");

export function formatWhole(raw) {
  return group(((raw + unit / 2n) / unit).toString());
}

export function formatHundredths(raw) {
  const hundredths = (raw + unit / 200n) / (unit / 100n);
  return `${group((hundredths / 100n).toString())}.${(hundredths % 100n).toString().padStart(2, "0")}`;
}

export function formatExact(raw) {
  const fraction = (raw % unit).toString().padStart(18, "0").replace(/0+$/, "");
  return group((raw / unit).toString()) + (fraction ? `.${fraction}` : "");
}

const months = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
export function hourLabel(hour) {
  const [date, time] = hour.split("T");
  return `${Number(date.slice(8))} ${months[Number(date.slice(5, 7)) - 1]} ${time}:00 UTC`;
}

export const transferKey = (row) => `${row.tx}:${row.log_index}`;

// Wallet rows say which side the other address is on; a read's block range
// says which 12-hour chunk each transfer belongs to.
export function placedTransfers({ rows, reads }) {
  return transferBinds.flatMap((bind) => {
    const id = walletOfAddress.get(bind.params.wallet).id;
    return rows[bind.name].map((row) => {
      const chunk = reads[bind.name].findIndex(
        (read) => row.block >= read.from_block && row.block < read.to_block,
      );
      if (chunk < 0)
        throw new Error(
          `${bind.name} has a transfer at block ${row.block} outside the window.`,
        );
      const counterparty = row.counterparty.toLowerCase();
      const own = bind.params.wallet;
      return {
        wallet: id,
        key: transferKey(row),
        chunk,
        block: row.block,
        token: row.token.toLowerCase(),
        from: row.direction === "in" ? counterparty : own,
        to: row.direction === "out" ? counterparty : own,
        value: BigInt(row.value),
      };
    });
  });
}

export function uniqueTransfers(placed) {
  const unique = new Map();
  for (const transfer of placed) {
    const seen = unique.get(transfer.key) ?? { ...transfer, seenIn: new Set() };
    seen.seenIn.add(transfer.wallet);
    unique.set(transfer.key, seen);
  }
  return [...unique.values()];
}

// Transfers that are not part of the theft are listed, never summed.
export function ignoredReason(transfer) {
  if (transfer.value === 0n) return zeroValueReason;
  const known = unsolicited.get(transfer.from) ?? unsolicited.get(transfer.to);
  if (known) return known;
  if (
    transfer.from.startsWith(poisoningPrefix) ||
    transfer.to.startsWith(poisoningPrefix)
  )
    return poisoningReason;
}

const sum = (items) => items.reduce((total, value) => total + value, 0n);
const strings = (values) => values.map(String);

// The kept transfers of a token from one address to another, with their
// blocks. A read says which block each transfer is in, so the page can place
// a transfer on the timeline.
function movesOf(transfers) {
  const kept = transfers.filter((transfer) => !ignoredReason(transfer));
  return (from, to, symbol) =>
    kept
      .filter(
        (transfer) =>
          transfer.from === from &&
          transfer.to === to &&
          transfer.token === addressOfSymbol[symbol],
      )
      .map(({ block, value }) => ({ block, value }));
}

function theftFlows(transfers) {
  const moves = movesOf(transfers);
  return (from, to, symbol) =>
    sum(moves(from, to, symbol).map((move) => move.value));
}

// When the Primary Receiver's tokens reached the DEX Swapper and the cmETH
// Holder, and when the DEX Swapper sent them to each venue.
export function transferMoves(fetched) {
  const moves = movesOf(uniqueTransfers(placedTransfers(fetched)));
  const [, exp1, exp2, exp4] = coreOwners;
  return {
    stETH: moves(exp1, exp2, "stETH"),
    mETH: moves(exp1, exp2, "mETH"),
    cmETH: moves(exp1, exp4, "cmETH"),
    venues: venues.map(({ id, address, symbol }) => ({
      id,
      sent: moves(exp2, address, symbol),
    })),
  };
}

function dispersalView(fetched, core) {
  const hourly = hourSeries(fetched.rows[nativeAll], dispersalHours, allOwners);
  const column = (owner) =>
    filled(dispersalHours.map((hour) => hourly.balances.get(owner).get(hour)));
  const [exp1Hourly, exp5Hourly] = [coreOwners[1], coreOwners[4]].map(column);
  const dispersalColumns = dispersalWallets.map(column);
  const all49 = dispersalHours.map((_, hour) =>
    sum(dispersalColumns.map((values) => values[hour])),
  );
  const afterHeistDay = 24;
  let drainStart = null;
  for (let hour = afterHeistDay; hour < exp5Hourly.length; hour++)
    if (exp5Hourly[hour] < exp5Hourly[hour - 1]) {
      drainStart = hour;
      break;
    }
  const drainFrom = drainStart === null ? null : exp5Hourly[drainStart - 1];
  const counts = [
    dispersal.fromPrimaryReceiver.length,
    dispersal.fromSwapConsolidator.length,
  ];
  const stepDowns = [coreOwners[1], coreOwners[4]].map((owner) =>
    countStepDowns(core.balances.get(owner)),
  );
  return {
    dispersal: {
      hours: dispersalHours,
      all49: strings(all49),
      primaryReceiver: strings(exp1Hourly),
      swapConsolidator: strings(exp5Hourly),
      consolidatorDrainHour:
        drainStart === null ? null : dispersalHours[drainStart],
    },
    summary: {
      wallets: counts[0] + counts[1],
      fromPrimaryReceiver: stepDowns[0],
      fromSwapConsolidator: stepDowns[1],
      eachEth: "10000",
      allAtEnd: all49.at(-1).toString(),
      consolidatorSentLater:
        drainFrom === null ? "0" : (drainFrom - exp5Hourly.at(-1)).toString(),
    },
  };
}

export function shape(fetched) {
  const { rows, reads } = fetched;
  const transfers = uniqueTransfers(placedTransfers(fetched));
  const moved = theftFlows(transfers);
  const [cold, exp1, exp2, exp4] = coreOwners;
  const core = blockSeries(rows[nativeCore], reads[nativeCore][0], coreOwners);
  const coreFilled = coreOwners.map((owner) =>
    filled(core.balances.get(owner)),
  );
  const coldDrop = largestChange(coreFilled[0], -1);
  // The Swap Consolidator received the swap proceeds in several transfers.
  // Its peak ETH balance is what it held once those had arrived.
  const toConsolidator = coreFilled[4].reduce(
    (most, value) => (value > most ? value : most),
    0n,
  );
  const { dispersal: dispersalSeries, summary } = dispersalView(fetched, core);

  const tokenRows = rows[tokenBalance];
  const lastBalance = (owner, symbol) =>
    BigInt(
      tokenRows.findLast(
        (row) =>
          row.owner?.toLowerCase() === owner &&
          row.token.toLowerCase() === addressOfSymbol[symbol] &&
          row.hour === tokenHours.at(-1),
      )?.balance ?? 0,
    );

  const ignored = transfers
    .filter((transfer) => ignoredReason(transfer))
    .map((transfer) => ({
      wallet: walletOfAddress.get(
        walletOfAddress.has(transfer.to) ? transfer.to : transfer.from,
      ).id,
      counterparty: walletOfAddress.has(transfer.to)
        ? transfer.from
        : transfer.to,
      symbol: symbolOf.get(transfer.token),
      value: transfer.value.toString(),
      reason: ignoredReason(transfer),
    }));
  const dustToPrimary = sum(
    ignored
      .filter(
        (entry) => entry.wallet === "exp1" && entry.reason !== zeroValueReason,
      )
      .map((entry) => BigInt(entry.value)),
  );

  const theft = {
    block: coldDrop.index === null ? null : core.fromBlock + coldDrop.index,
    ETH: coldDrop.amount.toString(),
    stETH: moved(cold, exp1, "stETH").toString(),
    mETH: moved(cold, exp1, "mETH").toString(),
    cmETH: moved(cold, exp1, "cmETH").toString(),
  };
  const view = {
    window: { from: dispersalWindow.from_time, to: dispersalWindow.to_time },
    tokens,
    wallets: wallets.map(({ id, label, etherscanLabel, address, sources }) => ({
      id,
      label,
      etherscanLabel,
      address,
      sources,
    })),
    sweeper,
    heist: {
      fromBlock: core.fromBlock,
      toBlock: core.toBlock,
      drainBlock: theft.block,
      series: Object.fromEntries(
        wallets.map((entry, index) => [entry.id, strings(coreFilled[index])]),
      ),
    },
    dispersal: dispersalSeries,
    dispersalSummary: {
      ...summary,
      primaryReceiverKept: coreFilled[1].at(-1).toString(),
    },
    theft,
    conversion: {
      toSwapper: {
        stETH: moved(exp1, exp2, "stETH").toString(),
        mETH: moved(exp1, exp2, "mETH").toString(),
      },
      venues: venues.map(({ id, label, address, symbol }) => ({
        id,
        label,
        symbol,
        amount: moved(exp2, address, symbol).toString(),
      })),
      ethToConsolidator: toConsolidator.toString(),
    },
    cmeth: {
      stolen: moved(exp1, exp4, "cmETH").toString(),
      roundTrips: {
        out: moved(exp4, delayedWithdraw, "cmETH").toString(),
        in: moved(delayedWithdraw, exp4, "cmETH").toString(),
      },
      recovered: moved(exp4, zeroAddress, "cmETH").toString(),
      held: lastBalance(exp4, "cmETH").toString(),
    },
    dust: {
      ignored,
      primaryReceiverStEthLeft: (
        lastBalance(exp1, "stETH") - dustToPrimary
      ).toString(),
    },
    outside,
    transfers: transfers.length,
  };
  view.answer = answerLines(view);
  return view;
}

function answerLines(view) {
  const { theft, dispersalSummary: summary } = view;
  const [cold] = view.wallets;
  const left = BigInt(summary.allAtEnd);
  const each = BigInt(summary.eachEth) * unit;
  const fromPrimary = formatWhole(BigInt(summary.fromPrimaryReceiver) * each);
  const fromConsolidator = formatWhole(
    BigInt(summary.fromSwapConsolidator) * each,
  );
  const went = `${summary.wallets} wallets: ${fromPrimary} ETH (Primary Receiver), ${fromConsolidator} ETH (Swap Consolidator)`;
  const amounts = [
    `${formatWhole(BigInt(theft.ETH))} ETH`,
    `${formatWhole(BigInt(theft.stETH))} stETH`,
    `${formatWhole(BigInt(theft.mETH))} mETH`,
    `${formatWhole(BigInt(theft.cmETH))} cmETH`,
  ];
  return [
    theft.block === null
      ? `${cold.label} lost no ETH in this window.`
      : `${amounts.slice(0, -1).join(", ")} and ${amounts.at(-1)} left ${cold.label} in block ${theft.block}.`,
    left === 0n
      ? `${went}.`
      : left < unit
        ? `${went}; ${formatHundredths(left)} ETH left.`
        : `${went}; ${formatWhole(left)} ETH left.`,
  ];
}
