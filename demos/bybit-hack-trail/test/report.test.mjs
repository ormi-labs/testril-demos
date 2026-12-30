import { test } from "node:test";
import assert from "node:assert/strict";
import { check } from "../src/check.mjs";
import { sweeper, venues } from "../src/actors.mjs";
import { dispersal, dispersalWallets } from "../src/dispersal.mjs";
import {
  binds,
  formatExact,
  formatWhole,
  nativeAll,
  nativeCore,
  shape,
  tokenBalance,
  tokens,
  transferBinds,
  wallets,
} from "../src/report.mjs";
import { countStepDowns } from "../src/series.mjs";
import { fixtureBinds, fixtureFetched, fixtureTheftBlock } from "./fixture.mjs";

const fetched = () => structuredClone(fixtureFetched());
const [stEth, mEth, cmEth] = tokens.map((token) => token.address);
const unit = 10n ** 18n;
const [cold, primary] = wallets.map((wallet) => wallet.address);

test("the binds are ten reads of three query types", () => {
  assert.deepEqual(
    binds.map((bind) => [bind.name, bind.function_slug]),
    [
      ["native-core-3h", "native.balance"],
      ["native-all-12d", "native.balance"],
      ["token-balance-cold-wallet-1", "erc20.token_balance"],
      ["token-balance-exploiter-1", "erc20.token_balance"],
      ["token-balance-exploiter-2", "erc20.token_balance"],
      ["token-balance-exploiter-4", "erc20.token_balance"],
      ["transfers-cold-wallet-1", "erc20.wallet_transfers"],
      ["transfers-exploiter-1", "erc20.wallet_transfers"],
      ["transfers-exploiter-2", "erc20.wallet_transfers"],
      ["transfers-exploiter-4", "erc20.wallet_transfers"],
    ],
  );
  assert.equal(fixtureBinds, binds);
  assert.ok(binds.every((bind) => bind.chain_id === 1));
  const [core, all, balance] = binds;
  assert.equal(core.params.owners.length, 5);
  assert.equal("by" in core.params, false);
  assert.deepEqual(core.window, {
    from_time: "2025-02-21T14:00:00Z",
    to_time: "2025-02-21T17:00:00Z",
  });
  assert.equal(all.params.owners.length, 54);
  assert.equal(all.params.by, "hour");
  assert.deepEqual(all.window, {
    from_time: "2025-02-21T00:00:00Z",
    to_time: "2025-03-05T00:00:00Z",
  });
  assert.equal(balance.params.by, "hour");
  assert.equal(balance.params.reads.owners.length, 1);
  for (const bind of transferBinds) {
    assert.equal(bind.read.chunk_hours, 12);
    assert.equal(bind.window.to_time, "2025-02-23T00:00:00Z");
  }
});

test("the dispersal list holds 49 distinct wallets, 40 and 9", () => {
  assert.equal(dispersal.fromPrimaryReceiver.length, 40);
  assert.equal(dispersal.fromSwapConsolidator.length, 9);
  assert.equal(new Set(dispersalWallets).size, 49);
});

test("check passes every cross-check on the fixture", () => {
  const passed = check(fetched());
  assert.equal(passed.length, 10);
  assert.match(passed[0], /^19 transfers counted once each/);
});

test("shape reads the theft, conversion, cmETH round trips, dust and dispersal from the rows", () => {
  const view = shape(fetched());
  assert.equal(view.theft.block, fixtureTheftBlock);
  assert.deepEqual(
    [view.theft.ETH, view.theft.stETH, view.theft.mETH, view.theft.cmETH],
    [401000n * unit, 90000n * unit, 8000n * unit, 15000n * unit].map(String),
  );
  const venueAmounts = Object.fromEntries(
    view.conversion.venues.map((venue) => [venue.id, BigInt(venue.amount)]),
  );
  assert.deepEqual(
    Object.keys(venueAmounts),
    venues.map((venue) => venue.id),
  );
  assert.equal(
    venueAmounts.paraswap + venueAmounts.dodo,
    BigInt(view.conversion.toSwapper.stETH),
  );
  assert.equal(venueAmounts.uniswap, BigInt(view.conversion.toSwapper.mETH));
  assert.equal(view.conversion.ethToConsolidator, String(98000n * unit));
  // The round trips run twice, 30,000 out and back, yet only 15,000 was stolen.
  assert.equal(view.cmeth.stolen, String(15000n * unit));
  assert.equal(view.cmeth.roundTrips.out, String(30000n * unit));
  assert.equal(view.cmeth.roundTrips.in, view.cmeth.roundTrips.out);
  assert.equal(view.cmeth.recovered, view.cmeth.stolen);
  assert.equal(view.cmeth.held, "0");
  assert.deepEqual(
    view.dust.ignored.map((entry) => [entry.value, entry.reason]),
    [
      ["2000000000000000", "unsolicited stETH dust"],
      ["1000000000000000", "unsolicited stETH dust"],
      ["0", "zero-value address poisoning"],
    ],
  );
  assert.equal(view.dust.primaryReceiverStEthLeft, "0");
  assert.equal(view.dispersalSummary.fromPrimaryReceiver, 40);
  assert.equal(view.dispersalSummary.fromSwapConsolidator, 9);
  assert.equal(view.dispersal.consolidatorDrainHour, "2025-03-03T15");
  assert.equal(
    view.dispersalSummary.consolidatorSentLater,
    String(8000n * unit),
  );
  assert.deepEqual(Object.keys(view.heist.series), [
    "cold1",
    "exp1",
    "exp2",
    "exp4",
    "exp5",
  ]);
  assert.equal(JSON.stringify(view).includes(sweeper.address.slice(2)), true);
  assert.equal(JSON.stringify(view.heist).includes(sweeper.address), false);
  assert.deepEqual(view.answer, [
    `401,000 ETH, 90,000 stETH, 8,000 mETH and 15,000 cmETH left Bybit Cold Wallet 1 in block ${fixtureTheftBlock}.`,
    "49 wallets: 400,000 ETH (Primary Receiver), 90,000 ETH (Swap Consolidator).",
  ]);
});

test("step-downs of 10,000 ETH are counted with a little gas allowed", () => {
  const ten = 10000n * unit;
  // The first drop is 1 wei short of 10,000 ETH, which still counts: a
  // same-block receipt can leave the balance a little under a 10,000 ETH send.
  assert.equal(countStepDowns([3n * ten, 2n * ten + 1n, ten - unit / 100n]), 2);
  assert.equal(countStepDowns([3n * ten, ten]), 2);
  assert.equal(countStepDowns([2n * ten, ten + unit]), 0);
});

const throwsFor = (change, pattern) => {
  const input = fetched();
  change(input);
  assert.throws(() => check(input), pattern);
};
const coreRows = (input) => input.rows[nativeCore];
const hourlyRows = (input) => input.rows[nativeAll];

test("check fails on a missing or repeated page row", () => {
  throwsFor((input) => coreRows(input).splice(7, 1), /missing a block row/);
  throwsFor(
    (input) => coreRows(input).push({ ...coreRows(input)[0] }),
    /repeated one/,
  );
  throwsFor((input) => hourlyRows(input).pop(), /missing an hourly row/);
});

test("check fails when the block-by-block and hourly balances disagree", () => {
  throwsFor((input) => {
    const rows = coreRows(input);
    rows.findLast((row) => row.owner === primary).balance = "1";
  }, /different hourly ETH balance/);
});

test("check fails when Cold Wallet 1 lost more than the Primary Receiver gained", () => {
  throwsFor((input) => {
    for (const row of coreRows(input))
      if (row.owner === primary && row.block === fixtureTheftBlock)
        row.balance = (BigInt(row.balance) - unit).toString();
  }, /gained/);
});

test("check fails when a dispersal wallet never held 10,000 ETH", () => {
  throwsFor((input) => {
    for (const row of hourlyRows(input))
      if (row.owner === dispersalWallets[3] && row.hour <= "2025-02-21T16")
        row.balance = "0";
  }, /never held 10,000 ETH/);
});

test("check fails when a transfer is listed twice, missing on one side or disagreed on", () => {
  throwsFor((input) => {
    const rows = input.rows["transfers-exploiter-1"];
    rows.push({ ...rows[0] });
  }, /is listed twice/);
  throwsFor(
    (input) => input.rows["transfers-exploiter-2"].shift(),
    /is missing from DEX Swapper/,
  );
  throwsFor((input) => {
    input.rows["transfers-exploiter-1"][0].value = "1";
  }, /disagree/);
});

test("check fails when the cmETH round trips or the dust change the balances", () => {
  throwsFor((input) => {
    const rows = input.rows["transfers-exploiter-4"];
    rows.splice(
      rows.findIndex(
        (row) => row.direction === "in" && row.counterparty !== primary,
      ),
      1,
    );
  }, /balance moved|did not all return/);
  throwsFor((input) => {
    const last = input.rows[tokenBalance].findLast(
      (row) => row.owner === primary && row.token === stEth,
    );
    last.balance = (BigInt(last.balance) + unit).toString();
  }, /balance moved|beyond the dust/);
});

const driftFrom = (input, hour) => {
  for (const row of input.rows[tokenBalance])
    if (row.owner === cold && row.token === stEth && row.hour >= hour)
      row.balance = (BigInt(row.balance) + unit / 50n).toString();
};

test("check allows the 12:00 UTC stETH rebase drift in its chunk but not in another", () => {
  const rebase = fetched();
  driftFrom(rebase, "2025-02-21T12");
  assert.doesNotThrow(() => check(rebase));
  const stray = fetched();
  driftFrom(stray, "2025-02-22T04");
  assert.throws(() => check(stray), /balance moved by/);
});

test("check fails when a read is not in 12-hour chunks, or a transfer falls outside, or a token is foreign", () => {
  throwsFor(
    (input) => input.reads["transfers-cold-wallet-1"].pop(),
    /12-hour chunks/,
  );
  throwsFor((input) => {
    input.rows["transfers-cold-wallet-1"][0].block = 1;
  }, /outside the window/);
  throwsFor((input) => {
    input.rows["transfers-cold-wallet-1"][0].token = `0x${"1".repeat(40)}`;
  }, /token outside the trail/);
  throwsFor(
    (input) =>
      input.rows[tokenBalance].push({ ...input.rows[tokenBalance][0] }),
    /stray or repeated/,
  );
});

test("amounts are formatted whole for labels and exact for citations", () => {
  assert.equal(formatWhole(1234567n * unit + unit / 2n), "1,234,568");
  assert.equal(formatExact(1234n * unit + 5n), "1,234.000000000000000005");
  assert.equal(formatExact(2n * unit), "2");
  assert.ok([stEth, mEth, cmEth].every(Boolean));
});
