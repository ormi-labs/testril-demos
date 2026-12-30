import { test } from "node:test";
import assert from "node:assert/strict";
import { check } from "../src/check.mjs";
import {
  binds,
  formatExact,
  formatWhole,
  hours,
  shape,
  tokenBalanceBinds,
  tokens,
  transferBinds,
  wallets,
} from "../src/report.mjs";
import { stateAt } from "../src/timeline.mjs";
import { fixtureBinds, fixtureFetched, fixtureHackHour } from "./fixture.mjs";

const fetched = () => structuredClone(fixtureFetched());
const [stEth] = tokens.map((token) => token.address);
const unit = 10n ** 18n;

test("the binds are twelve reads, two per trail wallet, and no native balance", () => {
  assert.equal(binds.length, 12);
  assert.equal(transferBinds.length, 6);
  assert.equal(tokenBalanceBinds.length, 6);
  assert.deepEqual(
    [...new Set(binds.map((bind) => bind.function_slug))].sort(),
    ["erc20.token_balance", "erc20.wallet_transfers"],
  );
  assert.ok(binds.every((bind) => bind.chain_id === 1));
  assert.equal(hours.length, 192);
  assert.deepEqual(
    binds.map((bind) => bind.window),
    binds.map(() => ({
      from_time: "2025-02-21T00:00:00Z",
      to_time: "2025-03-01T00:00:00Z",
    })),
  );
  assert.equal(fixtureBinds, binds);
  const balance = tokenBalanceBinds[1].params;
  assert.deepEqual(balance.reads.owners, [wallets[1].address]);
  assert.equal(balance.by, "hour");
});

test("check counts each transfer once, matches both sides and reconciles every hourly balance", () => {
  const passed = check(fetched());
  assert.equal(passed.length, 3);
  assert.match(passed[0], /^15 transfers counted once each/);
});

test("check fails when a transfer is listed twice in one wallet's read", () => {
  const input = fetched();
  const rows = input.rows["transfers-exploiter-1"];
  rows.push({ ...rows[0] });
  assert.throws(() => check(input), /is listed twice/);
});

test("check fails when a transfer between trail wallets is missing on one side", () => {
  const input = fetched();
  input.rows["transfers-exploiter-2"].shift();
  assert.throws(() => check(input), /is missing from Bybit Exploiter 2/);
});

test("check fails when the two sides disagree about an amount", () => {
  const input = fetched();
  input.rows["transfers-exploiter-1"][0].value = "1";
  assert.throws(() => check(input), /disagree/);
});

test("check fails when a balance does not follow its transfers", () => {
  const input = fetched();
  const row = input.rows["token-balance-exploiter-2"].find(
    (candidate) => candidate.hour === hours[18] && candidate.token === stEth,
  );
  row.balance = (BigInt(row.balance) + unit).toString();
  assert.throws(() => check(input), /balance moved by/);
});

test("check allows the 12:00 UTC stETH rebase but not the same drift at another hour", () => {
  const rebase = fetched();
  const hourIndex = hours.indexOf("2025-02-22T12");
  const drift = (input, index) => {
    for (const row of input.rows["token-balance-exploiter-2"])
      if (row.token === stEth && hours.indexOf(row.hour) >= index)
        row.balance = (BigInt(row.balance) + unit / 50n).toString();
  };
  drift(rebase, hourIndex);
  assert.doesNotThrow(() => check(rebase));
  const stray = fetched();
  drift(stray, hourIndex + 4);
  assert.throws(() => check(stray), /balance moved by/);
});

test("check fails when a read is not hour by hour or a transfer falls outside it", () => {
  const coarse = fetched();
  coarse.reads["transfers-cold-wallet-1"].pop();
  assert.throws(() => check(coarse), /hour by hour/);
  const outside = fetched();
  outside.rows["transfers-cold-wallet-1"][0].block = 1;
  assert.throws(() => check(outside), /outside the window/);
});

test("check fails on a token outside the trail and on a stray balance row", () => {
  const token = fetched();
  token.rows["transfers-cold-wallet-1"][0].token = `0x${"1".repeat(40)}`;
  assert.throws(() => check(token), /token outside the trail/);
  const stray = fetched();
  stray.rows["token-balance-exploiter-2"].push({
    hour: "2025-03-01T00",
    token: stEth,
    balance: "1",
  });
  assert.throws(() => check(stray), /stray or repeated/);
});

test("shape answers where the funds went from the data", () => {
  const view = shape(fetched());
  assert.equal(view.hackHour, fixtureHackHour);
  assert.match(
    view.answer[0],
    /^On 21 Feb 14:00 UTC, Bybit: Cold Wallet 1 sent 1,000 stETH, 100 mETH and 200 cmETH to Bybit Exploiter 1\.$/,
  );
  assert.match(view.answer[1], /sent 1,000 stETH, 60 mETH and 200 cmETH on to/);
  assert.match(view.answer[1], /still held 5 stETH and 40 mETH\.$/);
  assert.deepEqual(
    view.wallets.map((wallet) => wallet.column),
    [0, 1, 2, 2, 2, 2],
  );
  assert.equal(view.untracked.column, 3);
  assert.equal(view.transfers, 15);
  assert.ok(view.flows.every((flow) => flow.from !== "untracked"));
});

test("a later Cold Wallet 1 transfer is not credited to the hack hour", () => {
  const input = fetched();
  const block = input.reads["transfers-cold-wallet-1"][20].from_block + 1;
  const transfer = {
    ...input.rows["transfers-cold-wallet-1"][0],
    block,
    tx: `0x${"9".repeat(64)}`,
    value: (7n * unit).toString(),
  };
  input.rows["transfers-cold-wallet-1"].push(transfer);
  const { direction: _, counterparty: __, ...event } = transfer;
  input.rows["transfers-exploiter-1"].push({
    ...event,
    counterparty: wallets[0].address,
    direction: "in",
  });
  const view = shape(input);
  assert.match(
    view.answer[0],
    /^On 21 Feb 14:00 UTC, .* sent 1,000 stETH, 100 mETH and 200 cmETH to Bybit Exploiter 1\. In the whole window it sent 1,007 stETH, 100 mETH and 200 cmETH\.$/,
  );
});

test("without a Cold Wallet 1 transfer to Exploiter 1 there is no hack hour", () => {
  const input = fetched();
  input.rows["transfers-cold-wallet-1"] = [];
  input.rows["transfers-exploiter-1"] = input.rows[
    "transfers-exploiter-1"
  ].filter((row) => row.counterparty !== wallets[0].address);
  const view = shape(input);
  assert.equal(view.hackHour, null);
  assert.equal(
    view.answer[0],
    "Bybit: Cold Wallet 1 sent nothing to Bybit Exploiter 1 in this window.",
  );
});

test("the timeline moves flows and balances with the hour and the token filter", () => {
  const view = shape(fetched());
  const all = tokens.map((token) => token.symbol);
  const before = stateAt(view, fixtureHackHour - 1, all);
  assert.equal(before.balances["cold-wallet-1"] > 0n, true);
  assert.ok(before.edges.every((edge) => edge.cumulativeTotal === 0n));

  const hack = stateAt(view, fixtureHackHour, all);
  assert.equal(hack.edges.filter((edge) => edge.active).length, 1);
  assert.equal(hack.balances["exploiter-1"], 1300n * unit);

  const later = stateAt(view, 15, ["stETH"]);
  const toTwo = later.edges.find(
    (edge) => edge.key === "exploiter-1>exploiter-2",
  );
  assert.equal(toTwo.cumulative.stETH, 600n * unit);
  assert.equal(toTwo.active, true);
  assert.equal(
    later.edges.some((edge) => "mETH" in edge.cumulative),
    false,
  );

  const end = stateAt(view, 191, ["stETH"]);
  const toOutside = end.edges.find(
    (edge) => edge.key === "exploiter-2>untracked",
  );
  assert.equal(toOutside.cumulative.stETH, 300n * unit);
  assert.equal(
    end.edges.every((edge) => edge.active === false),
    true,
  );
});

test("amounts are formatted whole for labels and exact for citations", () => {
  assert.equal(formatWhole(1234567n * unit + unit / 2n), "1,234,568");
  assert.equal(formatExact(1234n * unit + 5n), "1,234.000000000000000005");
  assert.equal(formatExact(2n * unit), "2");
});
