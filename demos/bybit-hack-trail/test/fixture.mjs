import { withTokenOwners } from "../src/fetch.mjs";
import {
  allOwners,
  binds,
  coreOwners,
  dispersalHours,
  heistWindow,
  nativeAll,
  nativeCore,
  tokenHours,
  tokenWindow,
  tokens,
  transferBinds,
} from "../src/report.mjs";
import { delayedWithdraw, venues, zeroAddress } from "../src/actors.mjs";
import { dispersal, dispersalWallets } from "../src/dispersal.mjs";
import { blockAt } from "./fake-testril.mjs";

// Placeholder sample data. The amounts are round numbers, the transaction
// hashes count up from 1 and the outside addresses repeat one digit, so no
// row can pass for a real transfer.
const unit = 10n ** 18n;
const whole = (amount) => BigInt(amount) * unit;
const [stEth, mEth, cmEth] = tokens.map((token) => token.address);
const [cold, exploiter1, exploiter2, exploiter4, exploiter5] = coreOwners;
const [paraSwap, dodo, uniswap] = venues.map((venue) => venue.address);
const outsideA = `0x${"a".repeat(40)}`;
const dustSender = "0xa7f5d0c2b6dad000abc3a5f0db7386041ef27bb8";
const poisoner = `0xa4b24033${"e".repeat(32)}`;

export const fixtureBinds = binds;
const tokenStartBlock = blockAt(tokenWindow.from_time);
const heistStartBlock = blockAt(heistWindow.from_time);
const blocksPerHour = blockAt("2025-02-21T01:00:00Z") - tokenStartBlock;
const heistSteps = blockAt(heistWindow.to_time) - heistStartBlock;
export const fixtureTheftBlock = heistStartBlock + 76;

// Block-by-block ETH moves, as [block offset in the 3 hours, from, to, whole ETH].
const ethMoves = [
  [76, cold, exploiter1, 401000],
  ...dispersal.fromPrimaryReceiver.map((wallet, i) => [
    145 + i * 11,
    exploiter1,
    wallet,
    10000,
  ]),
  [200, outsideA, exploiter2, 74000],
  [210, outsideA, exploiter2, 15000],
  [220, outsideA, exploiter2, 9000],
  [230, exploiter2, exploiter5, 98000],
  ...dispersal.fromSwapConsolidator.map((wallet, i) => [
    620 + i,
    exploiter5,
    wallet,
    10000,
  ]),
];
const startingEth = [[cold, 401000]];
const consolidatorEmptiesHour = 255;
const dispersalEmptiesHour = (index) => 24 + index * 5;

function ethAfterBlock(owner, offset) {
  let balance = whole(startingEth.find(([who]) => who === owner)?.[1] ?? 0);
  for (const [at, from, to, amount] of ethMoves)
    if (at <= offset) {
      if (from === owner) balance -= whole(amount);
      if (to === owner) balance += whole(amount);
    }
  return balance;
}

function nativeCoreRows() {
  return Array.from({ length: heistSteps }, (_, offset) =>
    coreOwners.map((owner) => ({
      block: heistStartBlock + offset,
      owner,
      balance: ethAfterBlock(owner, offset).toString(),
    })),
  ).flat();
}

// After 17:00 UTC the 49 wallets empty out one after another and the Swap
// Consolidator empties on 3 Mar.
function ethAtHour(owner, hour) {
  if (hour <= 16) return ethAfterBlock(owner, (hour - 13) * blocksPerHour - 1);
  if (owner === exploiter1) return whole(1000);
  if (owner === exploiter5)
    return whole(hour >= consolidatorEmptiesHour ? 0 : 8000);
  const index = dispersalWallets.indexOf(owner);
  if (index < 0) return 0n;
  return whole(hour >= dispersalEmptiesHour(index) ? 0 : 10000);
}

function nativeAllRows() {
  return dispersalHours.flatMap((hour, index) =>
    allOwners.map((owner) => ({
      hour,
      owner,
      balance: ethAtHour(owner, index).toString(),
    })),
  );
}

// [hour of the window, block in the hour, from, to, token, amount in wei]
const tokenMoves = [
  [14, 76, cold, exploiter1, stEth, whole(90000)],
  [14, 76, cold, exploiter1, mEth, whole(8000)],
  [14, 76, cold, exploiter1, cmEth, whole(15000)],
  [14, 130, exploiter1, exploiter2, stEth, whole(90000)],
  [14, 130, exploiter1, exploiter2, mEth, whole(8000)],
  [14, 131, exploiter1, exploiter4, cmEth, whole(15000)],
  [14, 200, exploiter2, paraSwap, stEth, whole(75000)],
  [14, 210, exploiter2, dodo, stEth, whole(15000)],
  [14, 220, exploiter2, uniswap, mEth, whole(8000)],
  [20, 40, exploiter4, delayedWithdraw, cmEth, whole(1)],
  [20, 40, exploiter4, delayedWithdraw, cmEth, whole(14999)],
  [20, 60, delayedWithdraw, exploiter4, cmEth, whole(15000)],
  [26, 40, exploiter4, delayedWithdraw, cmEth, whole(6000)],
  [26, 41, exploiter4, delayedWithdraw, cmEth, whole(9000)],
  [26, 60, delayedWithdraw, exploiter4, cmEth, whole(15000)],
  [33, 50, exploiter4, zeroAddress, cmEth, whole(15000)],
  [44, 10, dustSender, exploiter1, stEth, 2n * 10n ** 15n],
  [44, 11, dustSender, exploiter1, stEth, 10n ** 15n],
  [45, 5, poisoner, exploiter1, stEth, 0n],
];
const startingTokens = [
  [stEth, 90000],
  [mEth, 8000],
  [cmEth, 15000],
];
const rebaseHour = 36;

const events = tokenMoves.map(([hour, offset, from, to, token, value], i) => ({
  hour,
  block: tokenStartBlock + hour * blocksPerHour + offset,
  from,
  to,
  token,
  tx: `0x${(i + 1).toString(16).padStart(64, "0")}`,
  log_index: String(i % 5),
  value: value.toString(),
}));

function transferRows() {
  return Object.fromEntries(
    transferBinds.map((bind) => {
      const own = bind.params.wallet;
      return [
        bind.name,
        events
          .filter((event) => event.from === own || event.to === own)
          .map(({ from, to, hour: _, ...event }) => ({
            ...event,
            counterparty: from === own ? to : from,
            direction: from === to ? "self" : from === own ? "out" : "in",
          })),
      ];
    }),
  );
}

// Balances are read at the end of each hour. stETH gains 0.01% at the
// 12:00 UTC rebase on 22 Feb, as the real token's balances do.
function tokenBalanceRows() {
  const held = new Map();
  const add = (owner, token, amount) =>
    held.set(
      `${owner}:${token}`,
      (held.get(`${owner}:${token}`) ?? 0n) + amount,
    );
  for (const [token, amount] of startingTokens) add(cold, token, whole(amount));
  const owners = bindOwners();
  return tokenHours.flatMap((hour, index) => {
    if (index === rebaseHour)
      for (const [key, balance] of held)
        if (key.endsWith(stEth)) held.set(key, (balance * 10001n) / 10000n);
    for (const event of events)
      if (event.hour === index) {
        add(event.from, event.token, -BigInt(event.value));
        add(event.to, event.token, BigInt(event.value));
      }
    return owners.flatMap((owner) =>
      [stEth, mEth, cmEth].map((token) => ({
        hour,
        owner,
        token,
        balance: (held.get(`${owner}:${token}`) ?? 0n).toString(),
      })),
    );
  });
}
const bindOwners = () =>
  binds
    .filter((bind) => bind.function_slug === "erc20.token_balance")
    .map((bind) => bind.params.reads.owners[0]);

export function fixtureRowsByBind() {
  const owners = bindOwners();
  const balances = tokenBalanceRows();
  const names = [
    "token-balance-cold-wallet-1",
    "token-balance-exploiter-1",
    "token-balance-exploiter-2",
    "token-balance-exploiter-4",
  ];
  return {
    [nativeCore]: nativeCoreRows(),
    [nativeAll]: nativeAllRows(),
    ...Object.fromEntries(
      owners.map((owner, index) => [
        names[index],
        balances
          .filter((row) => row.owner === owner)
          .map(({ owner: _owner, ...row }) => row),
      ]),
    ),
    ...transferRows(),
  };
}

const isoSecond = (ms) => new Date(ms).toISOString().replace(".000Z", "Z");

// What the reads would report: each chunk's blocks and how many rows it held.
function readsOf(rows) {
  return Object.fromEntries(
    binds.map((bind) => {
      const chunk = bind.read?.chunk_hours;
      const from = Date.parse(bind.window.from_time);
      const to = Date.parse(bind.window.to_time);
      const step = chunk ? chunk * 3600000 : to - from;
      const parts = [];
      for (let start = from; start < to; start += step) {
        const part = {
          from_time: isoSecond(start),
          to_time: isoSecond(Math.min(start + step, to)),
        };
        const from_block = blockAt(part.from_time);
        const to_block = blockAt(part.to_time);
        const count = chunk
          ? rows[bind.name].filter(
              (row) => row.block >= from_block && row.block < to_block,
            ).length
          : rows[bind.name].length;
        parts.push({ ...part, from_block, to_block, count, pages: 1 });
      }
      return [bind.name, parts];
    }),
  );
}

export function fixtureFetched(rows = fixtureRowsByBind()) {
  return withTokenOwners(binds, { rows, reads: readsOf(rows) });
}

const sameParams = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// What the fake Testril answers for one bound function and read window.
export function fixtureRows() {
  const rows = fixtureRowsByBind();
  return (bound, window) => {
    const bind = binds.find(
      (candidate) =>
        candidate.function_slug === bound.function_slug &&
        candidate.chain_id === bound.chain_id &&
        sameParams(candidate.params, bound.params),
    );
    const all = rows[bind.name];
    if (bind.function_slug !== "erc20.wallet_transfers") return all;
    const [from, to] = [window.from_time, window.to_time].map(blockAt);
    return all.filter((row) => row.block >= from && row.block < to);
  };
}
