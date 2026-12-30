import {
  hours,
  placedTransfers,
  tokenBalanceBinds,
  tokens,
  transferBinds,
  transferKey,
  uniqueTransfers,
  wallets,
} from "./report.mjs";

const [stEth] = tokens.map((token) => token.address);
const tokenAddresses = tokens.map((token) => token.address);
const labelOf = new Map(wallets.map((entry) => [entry.address, entry.label]));
const label = (address) => labelOf.get(address) ?? address;
const rebaseHours = new Set(["12", "13"]);
const rebaseDriftDivisor = 5000n;
const roundingWeiPerTransfer = 2n;
const shareRoundingWei = 1n;

function checkOnceEach(rows) {
  for (const bind of transferBinds) {
    const seen = new Set();
    for (const row of rows[bind.name]) {
      const key = transferKey(row);
      const where = `${label(bind.params.wallet)} transfer ${key}`;
      if (!tokenAddresses.includes(row.token.toLowerCase()))
        throw new Error(`${where} is a token outside the trail.`);
      if (seen.has(key)) throw new Error(`${where} is listed twice.`);
      seen.add(key);
    }
  }
}

function checkBothSidesAgree(placed) {
  const first = new Map();
  for (const transfer of placed) {
    const other = first.get(transfer.key);
    const fields = ["from", "to", "token", "value", "hour"];
    if (other && fields.some((field) => other[field] !== transfer[field]))
      throw new Error(`Wallets disagree about transfer ${transfer.key}.`);
    first.set(transfer.key, transfer);
  }
  for (const transfer of uniqueTransfers(placed))
    for (const side of [transfer.from, transfer.to]) {
      const entry = wallets.find((candidate) => candidate.address === side);
      if (entry && !transfer.seenIn.has(entry.id))
        throw new Error(
          `Transfer ${transfer.key} is missing from ${entry.label}.`,
        );
    }
}

function checkReadHourByHour(reads) {
  for (const bind of transferBinds)
    if (
      reads[bind.name].map((read) => read.from_time.slice(0, 13)).join() !==
      hours.join()
    )
      throw new Error(`${bind.name} was not read hour by hour.`);
}

function balanceSeries(rows, bind) {
  const owner = bind.params.reads.owners[0];
  const series = new Map();
  for (const row of rows[bind.name]) {
    const token = row.token.toLowerCase();
    const key = `${token}:${row.hour}`;
    if (
      !tokenAddresses.includes(token) ||
      !hours.includes(row.hour) ||
      series.has(key) ||
      (row.owner !== undefined && row.owner.toLowerCase() !== owner)
    )
      throw new Error(`${bind.name} has a stray or repeated ${row.hour} row.`);
    series.set(key, BigInt(row.balance));
  }
  return series;
}

function allowedDrift(token, hour, balance, count) {
  if (token !== stEth) return 0n;
  const rebase = rebaseHours.has(hour.slice(11))
    ? balance / rebaseDriftDivisor
    : 0n;
  return rebase + roundingWeiPerTransfer * BigInt(count) + shareRoundingWei;
}

function checkBalancesFollowTransfers(rows, unique) {
  for (const bind of tokenBalanceBinds) {
    const owner = bind.params.reads.owners[0];
    const balances = balanceSeries(rows, bind);
    const mine = unique.filter(
      (transfer) =>
        (transfer.from === owner || transfer.to === owner) &&
        transfer.from !== transfer.to,
    );
    for (const token of tokenAddresses)
      for (let index = 1; index < hours.length; index++) {
        const before = balances.get(`${token}:${hours[index - 1]}`) ?? 0n;
        const after = balances.get(`${token}:${hours[index]}`) ?? 0n;
        const inHour = mine.filter(
          (transfer) => transfer.hour === index && transfer.token === token,
        );
        const moved = inHour.reduce(
          (sum, transfer) =>
            sum + (transfer.to === owner ? transfer.value : -transfer.value),
          0n,
        );
        const drift = after - before - moved;
        const allowed = allowedDrift(
          token,
          hours[index],
          before > after ? before : after,
          inHour.length,
        );
        if (drift > allowed || -drift > allowed)
          throw new Error(
            `${label(owner)} ${tokens.find((t) => t.address === token).symbol} balance moved by ${after - before} wei in ${hours[index]}, but its transfers moved ${moved} wei.`,
          );
      }
  }
}

export function check(fetched) {
  const { rows, reads } = fetched;
  checkOnceEach(rows);
  checkReadHourByHour(reads);
  const placed = placedTransfers(fetched);
  checkBothSidesAgree(placed);
  const unique = uniqueTransfers(placed);
  checkBalancesFollowTransfers(rows, unique);
  const shared = unique.filter((transfer) => transfer.seenIn.size > 1).length;
  return [
    `${unique.length} transfers counted once each by transaction and log index, ${shared} of them read from two trail wallets`,
    "Every transfer between two trail wallets appears, identical, on both sides",
    "Each wallet's hourly token balance changes by exactly its transfers in that hour (stETH is allowed a rebase drift of 0.02% in the 12:00 and 13:00 UTC hours and a few wei of share rounding)",
  ];
}
