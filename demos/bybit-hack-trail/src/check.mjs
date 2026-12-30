import { delayedWithdraw, walletOfAddress, zeroAddress } from "./actors.mjs";
import { dispersal, dispersalWallets } from "./dispersal.mjs";
import {
  allOwners,
  coreOwners,
  dispersalHours,
  heistHours,
  ignoredReason,
  nativeAll,
  nativeCore,
  placedTransfers,
  tokenBalance,
  tokenBalanceBinds,
  tokenHours,
  tokens,
  transferBinds,
  transferChunkHours,
  transferKey,
  uniqueTransfers,
} from "./report.mjs";
import {
  blockSeries,
  countStepDowns,
  filled,
  gasWei,
  hourSeries,
  largestChange,
} from "./series.mjs";

const tokenAddresses = tokens.map((token) => token.address);
const symbolOf = new Map(tokens.map((token) => [token.address, token.symbol]));
const [stEth] = tokenAddresses;
const [cold, exp1, exp2, exp4, exp5] = coreOwners;
const balanceOwners = coreOwners.slice(0, 4);
const label = (address) => walletOfAddress.get(address)?.label ?? address;
const rebaseDriftDivisor = 5000n;
const roundingWeiPerTransfer = 2n;
const shareRoundingWei = 1n;
const ethTolerance = 10n * gasWei;
const sum = (values) => values.reduce((total, value) => total + value, 0n);
const group = (n) => n.toLocaleString("en-US");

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
    const fields = ["from", "to", "token", "value", "chunk"];
    if (other && fields.some((field) => other[field] !== transfer[field]))
      throw new Error(`Wallets disagree about transfer ${transfer.key}.`);
    first.set(transfer.key, transfer);
  }
  for (const transfer of uniqueTransfers(placed))
    for (const side of [transfer.from, transfer.to]) {
      const entry = walletOfAddress.get(side);
      const read = transferBinds.some((bind) => bind.params.wallet === side);
      if (entry && read && !transfer.seenIn.has(entry.id))
        throw new Error(
          `Transfer ${transfer.key} is missing from ${entry.label}.`,
        );
    }
}

function checkReadInChunks(reads) {
  const chunkMs = transferChunkHours * 3600000;
  const [firstHour, lastHour] = [tokenHours[0], tokenHours.at(-1)];
  for (const bind of transferBinds) {
    const parts = reads[bind.name];
    const start = Date.parse(`${firstHour}:00:00Z`);
    const end = Date.parse(`${lastHour}:00:00Z`) + 3600000;
    const chunks = (end - start) / chunkMs;
    if (
      parts.length !== chunks ||
      parts.some(
        (part, index) =>
          Date.parse(part.from_time) !== start + index * chunkMs ||
          (index > 0 && part.from_block !== parts[index - 1].to_block),
      )
    )
      throw new Error(`${bind.name} was not read in 12-hour chunks.`);
  }
}

function checkPagesComplete(rows, reads) {
  const core = blockSeries(rows[nativeCore], reads[nativeCore][0], coreOwners);
  const gap = [...core.balances.values()].some((column) =>
    Array.from(column).some((value) => value === undefined),
  );
  if (core.strays || core.repeats || gap)
    throw new Error(
      `${nativeCore} is missing a block row or has a stray or repeated one.`,
    );
  const all = hourSeries(rows[nativeAll], dispersalHours, allOwners);
  const missing = [...all.balances.values()].some(
    (column) => column.size !== dispersalHours.length,
  );
  if (all.strays || all.repeats || missing)
    throw new Error(
      `${nativeAll} is missing an hourly row or has a stray or repeated one.`,
    );
  const seen = new Set();
  for (const row of rows[tokenBalance]) {
    const key = `${row.owner?.toLowerCase()}:${row.token?.toLowerCase()}:${row.hour}`;
    if (
      seen.has(key) ||
      !balanceOwners.includes(row.owner?.toLowerCase()) ||
      !tokenAddresses.includes(row.token?.toLowerCase()) ||
      !tokenHours.includes(row.hour)
    )
      throw new Error(
        `${tokenBalance} has a stray or repeated ${row.hour} row.`,
      );
    seen.add(key);
  }
  return `${group(rows[nativeCore].length)} block-by-block ETH rows for ${coreOwners.length} wallets and ${group(rows[nativeAll].length)} hourly rows for ${allOwners.length} wallets, none missing, repeated or stray`;
}

function checkBlocksMatchHours(rows, reads) {
  const core = blockSeries(rows[nativeCore], reads[nativeCore][0], coreOwners);
  const hourly = hourSeries(rows[nativeAll], dispersalHours, allOwners);
  const radius = 20;
  heistHours.forEach((hour, index) => {
    const end = Math.round(((index + 1) * core.steps) / heistHours.length) - 1;
    const near = index === heistHours.length - 1 ? 0 : radius;
    for (const owner of coreOwners) {
      const column = core.balances.get(owner);
      const around = column.slice(Math.max(end - near, 0), end + near + 1);
      if (!around.includes(hourly.balances.get(owner).get(hour)))
        throw new Error(
          `${label(owner)} has a different hourly ETH balance than block by block at the end of ${hour}:00.`,
        );
    }
  });
  return `Hourly ETH balances match the block-by-block balances at the end of ${heistHours.map((hour) => hour.slice(11)).join(":00, ")}:00 UTC`;
}

function checkEthAccounted(rows, reads) {
  const core = blockSeries(rows[nativeCore], reads[nativeCore][0], coreOwners);
  const stolen = largestChange(filled(core.balances.get(cold)), -1).amount;
  const hourly = hourSeries(rows[nativeAll], dispersalHours, allOwners);
  const lastHeistHour = heistHours.at(-1);
  const held = sum(
    allOwners.map((owner) => hourly.balances.get(owner).get(lastHeistHour)),
  );
  if (held + ethTolerance < stolen)
    throw new Error(
      `The ${allOwners.length} wallets held less ETH at the end of ${lastHeistHour}:00 than Cold Wallet 1 lost.`,
    );
  return `The ${allOwners.length} wallets held at least the stolen ETH once the dispersal finished`;
}

function checkTheftEqualsReceipt(rows, reads, placed) {
  const core = blockSeries(rows[nativeCore], reads[nativeCore][0], coreOwners);
  const [coldColumn, receiverColumn] = [cold, exp1].map((owner) =>
    filled(core.balances.get(owner)),
  );
  const drop = largestChange(coldColumn, -1);
  if (drop.index === null) throw new Error("Cold Wallet 1 lost no ETH.");
  const gain = receiverColumn[drop.index] - receiverColumn[drop.index - 1];
  if (gain !== drop.amount)
    throw new Error(
      `Cold Wallet 1 lost ${drop.amount} wei in block ${core.fromBlock + drop.index}, but the Primary Receiver gained ${gain} wei.`,
    );
  for (const token of tokenAddresses) {
    const side = (wallet, field, other) =>
      sum(
        placed
          .filter(
            (transfer) =>
              transfer.wallet === wallet &&
              transfer.token === token &&
              transfer[field] === other,
          )
          .map((transfer) => transfer.value),
      );
    if (side("cold1", "to", exp1) !== side("exp1", "from", cold))
      throw new Error(
        `Cold Wallet 1 and the Primary Receiver disagree about ${symbolOf.get(token)}.`,
      );
  }
  return `The ETH Cold Wallet 1 lost in block ${core.fromBlock + drop.index} is exactly what the Primary Receiver gained, and its token transfers match on both sides`;
}

function checkDispersal(rows, reads) {
  const core = blockSeries(rows[nativeCore], reads[nativeCore][0], coreOwners);
  const counts = [exp1, exp5].map((owner) =>
    countStepDowns(filled(core.balances.get(owner))),
  );
  const wanted = [
    dispersal.fromPrimaryReceiver.length,
    dispersal.fromSwapConsolidator.length,
  ];
  if (counts.join() !== wanted.join())
    throw new Error(
      `Expected ${wanted.join(" and ")} step-downs of 10,000 ETH, found ${counts.join(" and ")}.`,
    );
  const hourly = hourSeries(rows[nativeAll], dispersalHours, allOwners);
  const tenThousand = 10000n * 10n ** 18n;
  for (const wallet of dispersalWallets) {
    const peak = heistHours
      .map((hour) => hourly.balances.get(wallet).get(hour))
      .reduce((most, value) => (value > most ? value : most), 0n);
    if (peak < tenThousand - gasWei || peak > tenThousand + gasWei)
      throw new Error(`${wallet} never held 10,000 ETH while it was funded.`);
  }
  return `${counts.join(" + ")} step-downs of 10,000 ETH match the ${dispersalWallets.length} listed wallets, each of which held 10,000 ETH`;
}

function allowedDrift(token, balance, chunk, count) {
  if (token !== stEth) return 0n;
  const rebase = chunk % 2 === 1 ? balance / rebaseDriftDivisor : 0n;
  return rebase + roundingWeiPerTransfer * BigInt(count) + shareRoundingWei;
}

function checkBalancesFollowTransfers(rows, unique) {
  const balances = new Map();
  for (const row of rows[tokenBalance])
    balances.set(
      `${row.owner.toLowerCase()}:${row.token.toLowerCase()}:${row.hour}`,
      BigInt(row.balance),
    );
  const at = (owner, token, hour) =>
    balances.get(`${owner}:${token}:${tokenHours[hour]}`) ?? 0n;
  const chunks = tokenHours.length / transferChunkHours;
  for (const bind of tokenBalanceBinds)
    for (const owner of bind.params.reads.owners)
      for (const token of tokenAddresses)
        for (let chunk = 1; chunk < chunks; chunk++) {
          const before = at(owner, token, chunk * transferChunkHours - 1);
          const after = at(owner, token, (chunk + 1) * transferChunkHours - 1);
          const inChunk = unique.filter(
            (transfer) =>
              transfer.chunk === chunk &&
              transfer.token === token &&
              transfer.from !== transfer.to &&
              (transfer.from === owner || transfer.to === owner),
          );
          const moved = sum(
            inChunk.map((transfer) =>
              transfer.to === owner ? transfer.value : -transfer.value,
            ),
          );
          const drift = after - before - moved;
          const allowed = allowedDrift(
            token,
            before > after ? before : after,
            chunk,
            inChunk.length,
          );
          if (drift > allowed || -drift > allowed)
            throw new Error(
              `${label(owner)} ${symbolOf.get(token)} balance moved by ${after - before} wei in 12-hour chunk ${chunk + 1}, but its transfers moved ${moved} wei.`,
            );
        }
  return "Each wallet's token balance changes by exactly its transfers in every 12-hour chunk (stETH is allowed a rebase drift of 0.02% in chunks with the 12:00 and 13:00 UTC hours and a few wei of share rounding)";
}

const tokenSum = (unique, from, to, token) =>
  sum(
    unique
      .filter(
        (transfer) =>
          !ignoredReason(transfer) &&
          transfer.from === from &&
          transfer.to === to &&
          transfer.token === token,
      )
      .map((transfer) => transfer.value),
  );

function checkCmethRoundTrips(unique) {
  const [, , cmEth] = tokenAddresses;
  const out = tokenSum(unique, exp4, delayedWithdraw, cmEth);
  const back = tokenSum(unique, delayedWithdraw, exp4, cmEth);
  const stolen = tokenSum(unique, exp1, exp4, cmEth);
  const recovered = tokenSum(unique, exp4, zeroAddress, cmEth);
  if (out !== back)
    throw new Error("The cmETH sent to DelayedWithdraw did not all return.");
  if (stolen !== recovered)
    throw new Error("The cmETH recovered is not the cmETH stolen.");
  return "The cmETH round trips through DelayedWithdraw net to zero, and the cmETH recovered equals the cmETH stolen";
}

function checkDustExcluded(rows, unique) {
  const dust = sum(
    unique
      .filter(
        (transfer) =>
          ignoredReason(transfer) &&
          transfer.value > 0n &&
          transfer.to === exp1 &&
          transfer.token === stEth,
      )
      .map((transfer) => transfer.value),
  );
  const last = rows[tokenBalance].findLast(
    (row) =>
      row.owner.toLowerCase() === exp1 &&
      row.token.toLowerCase() === stEth &&
      row.hour === tokenHours.at(-1),
  );
  const left = BigInt(last?.balance ?? 0) - dust;
  // stETH rebases while the Primary Receiver holds it, so it can send the DEX
  // Swapper slightly more stETH than Cold Wallet 1 sent. That excess can make
  // the leftover sit a little below the dust. It is still dust, not stolen funds.
  const stolen = tokenSum(unique, cold, exp1, stEth);
  const sentOn = tokenSum(unique, exp1, exp2, stEth);
  const excess = sentOn > stolen ? sentOn - stolen : 0n;
  const allowed =
    dust / rebaseDriftDivisor + excess + 2n * roundingWeiPerTransfer;
  if (left > allowed || -left > allowed)
    throw new Error(
      `The Primary Receiver holds ${left} wei of stETH beyond the dust.`,
    );
  return "Dust and zero-value transfers are listed but never counted as stolen funds, and the Primary Receiver holds no stETH beyond the dust";
}

export function check(fetched) {
  const { rows, reads } = fetched;
  checkOnceEach(rows);
  checkReadInChunks(reads);
  const complete = checkPagesComplete(rows, reads);
  const placed = placedTransfers(fetched);
  checkBothSidesAgree(placed);
  const unique = uniqueTransfers(placed);
  const shared = unique.filter((transfer) => transfer.seenIn.size > 1).length;
  return [
    `${unique.length} transfers counted once each by transaction and log index, ${shared} of them read from two trail wallets`,
    "Every transfer between two trail wallets appears, identical, on both sides",
    complete,
    checkBlocksMatchHours(rows, reads),
    checkEthAccounted(rows, reads),
    checkTheftEqualsReceipt(rows, reads, placed),
    checkDispersal(rows, reads),
    checkBalancesFollowTransfers(rows, unique),
    checkCmethRoundTrips(unique),
    checkDustExcluded(rows, unique),
  ];
}
