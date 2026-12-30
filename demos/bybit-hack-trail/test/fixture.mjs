import {
  binds,
  hours,
  tokenBalanceBinds,
  tokens,
  transferBinds,
  wallets,
} from "../src/report.mjs";
import { blockAt } from "./fake-testril.mjs";

// Placeholder sample data. The amounts are round numbers, the transaction
// hashes count up from 1 and the outside addresses repeat one digit, so no
// row can pass for a real transfer.
const unit = 10n ** 18n;
const [stEth, mEth, cmEth] = tokens.map((token) => token.address);
const [cold, exploiter1, exploiter2, exploiter4, exploiter5, exploiter55] =
  wallets.map((wallet) => wallet.address);
const outsideA = `0x${"a".repeat(40)}`;
const outsideB = `0x${"b".repeat(40)}`;

export const fixtureBinds = binds;
export const fixtureHackHour = 14;

const startingHoldings = [
  [stEth, 1000n],
  [mEth, 100n],
  [cmEth, 200n],
];
const moves = [
  [14, cold, exploiter1, stEth, 1000n],
  [14, cold, exploiter1, mEth, 100n],
  [14, cold, exploiter1, cmEth, 200n],
  [15, exploiter1, exploiter2, stEth, 600n],
  [15, exploiter1, exploiter4, stEth, 400n],
  [16, exploiter1, exploiter5, mEth, 100n],
  [16, exploiter1, exploiter55, cmEth, 200n],
  [20, exploiter2, outsideA, stEth, 300n],
  [22, outsideB, exploiter2, stEth, 5n],
  [26, exploiter4, outsideB, stEth, 400n],
  [30, exploiter5, exploiter55, mEth, 40n],
  [40, exploiter55, outsideA, cmEth, 200n],
  [44, exploiter5, outsideA, mEth, 60n],
  [60, exploiter2, exploiter4, stEth, 300n],
  [70, exploiter4, outsideB, stEth, 300n],
];

const windowStartBlock = blockAt(binds[0].window.from_time);
const blocksPerHour = blockAt("2025-02-21T01:00:00Z") - windowStartBlock;
const hourOfBlock = (block) =>
  Math.floor((block - windowStartBlock) / blocksPerHour);
const rebaseHour = (index) => index % 24 === 12;

const events = moves.map(([hour, from, to, token, whole], index) => ({
  block: windowStartBlock + hour * blocksPerHour + 10 + index,
  from,
  to,
  token,
  tx: `0x${(index + 1).toString(16).padStart(64, "0")}`,
  log_index: String(index % 5),
  value: (whole * unit).toString(),
}));

function transferRows() {
  return Object.fromEntries(
    transferBinds.map((bind) => {
      const own = bind.params.wallet;
      return [
        bind.name,
        events
          .filter((event) => event.from === own || event.to === own)
          .map(({ from, to, ...event }) => ({
            ...event,
            counterparty: from === own ? to : from,
            direction: from === to ? "self" : from === own ? "out" : "in",
          })),
      ];
    }),
  );
}

// Balances are read at the end of each hour. stETH gains 0.01% at the
// 12:00 UTC rebase, as the real token's balances do.
function balanceRows() {
  const held = new Map();
  const add = (owner, token, amount) =>
    held.set(
      `${owner}:${token}`,
      (held.get(`${owner}:${token}`) ?? 0n) + amount,
    );
  for (const [token, whole] of startingHoldings) add(cold, token, whole * unit);
  const rows = Object.fromEntries(wallets.map((w) => [w.address, []]));
  hours.forEach((hour, index) => {
    if (rebaseHour(index))
      for (const [key, balance] of held)
        if (key.endsWith(stEth)) held.set(key, (balance * 10001n) / 10000n);
    for (const event of events)
      if (hourOfBlock(event.block) === index) {
        add(event.from, event.token, -BigInt(event.value));
        add(event.to, event.token, BigInt(event.value));
      }
    for (const wallet of wallets)
      for (const token of [stEth, mEth, cmEth]) {
        const balance = held.get(`${wallet.address}:${token}`) ?? 0n;
        if (balance > 0n)
          rows[wallet.address].push({
            hour,
            token,
            balance: balance.toString(),
          });
      }
  });
  return Object.fromEntries(
    tokenBalanceBinds.map((bind) => [
      bind.name,
      rows[bind.params.reads.owners[0]],
    ]),
  );
}

function hourlyReads(transfers) {
  return Object.fromEntries(
    Object.entries(transfers).map(([name, rows]) => [
      name,
      hours.map((hour, index) => {
        const from_block = windowStartBlock + index * blocksPerHour;
        const to_block = from_block + blocksPerHour;
        return {
          from_time: `${hour}:00:00Z`,
          to_time: `${hours[index + 1] ?? "2025-03-01T00"}:00:00Z`,
          from_block,
          to_block,
          count: rows.filter((r) => r.block >= from_block && r.block < to_block)
            .length,
        };
      }),
    ]),
  );
}

export function fixtureRowsByBind() {
  return { ...transferRows(), ...balanceRows() };
}

export function fixtureFetched(rows = fixtureRowsByBind()) {
  const transfers = Object.fromEntries(
    transferBinds.map((bind) => [bind.name, rows[bind.name]]),
  );
  return { rows, reads: hourlyReads(transfers) };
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
