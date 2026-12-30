import { heistWindow } from "../src/report.mjs";

const unit = 10n ** 18n;
const months = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const windowStart = Date.parse(heistWindow.from_time);
const windowMinutes = (Date.parse(heistWindow.to_time) - windowStart) / 60000;
const windowHour = heistWindow.from_time.slice(0, 13);

// The theft block's cited time is 14:15:11 to 14:16:11 UTC. No other block
// has a recorded or cited time, so no other block is given a clock time.
const theftClock = "14:16";

export const dayLabel = (iso) =>
  `${Number(iso.slice(8, 10))} ${months[Number(iso.slice(5, 7)) - 1]}`;

// Where a block sits in the 3-hour window, in proportion to its position.
// The balance chart's hover readout says "about" for it; the timeline uses it
// only to place its marker on the chart.
export function blockClock(step, steps) {
  const minutes = Math.floor((step * windowMinutes) / steps);
  return new Date(windowStart + minutes * 60000).toISOString().slice(0, 16);
}

// A share rounded to a whole percent, as a fraction.
const share = (part, whole) =>
  whole > 0n ? Number(((part * 200n) / whole + 1n) / 2n) / 100 : 0;

const biggest = (a, b) => (b > a ? b : a);

// For each block, the share of the 10,000 ETH sends that have left the sender.
function sendShares(balances, count, each) {
  let peak = 0n;
  return balances.map((balance) => {
    peak = biggest(peak, balance);
    const sent = Number((peak - balance + each / 2n) / each);
    return count ? Math.min(sent / count, 1) : 0;
  });
}

// For each block, the share of a list of transfers that has happened.
function transferShares(list, fromBlock, steps) {
  const added = new Array(steps).fill(0n);
  for (const { block, value } of list)
    if (block >= fromBlock && block - fromBlock < steps)
      added[block - fromBlock] += BigInt(value);
  const total = added.reduce((a, b) => a + b, 0n);
  let seen = 0n;
  return added.map((value) => share((seen += value), total));
}

// What has happened by each block of the 3 hours. Every element follows its
// own recorded series: the ETH balances, or the transfers into and out of the
// DEX Swapper, so nothing fills before it received anything.
function blockStates(view, moves) {
  const { heist, dispersalSummary: summary } = view;
  const steps = heist.series.cold1.length;
  const [primary, consolidator] = ["exp1", "exp5"].map((id) =>
    heist.series[id].map(BigInt),
  );
  const each = BigInt(summary.eachEth) * unit;
  const sends = [
    sendShares(primary, summary.fromPrimaryReceiver, each),
    sendShares(consolidator, summary.fromSwapConsolidator, each),
  ];
  let peak = 0n;
  const funded = consolidator.map((balance) => {
    peak = biggest(peak, balance);
    return peak;
  });
  const shares = (list) => transferShares(list, heist.fromBlock, steps);
  const [stETH, mETH, cmETH] = [moves.stETH, moves.mETH, moves.cmETH].map(
    shares,
  );
  const venues = moves.venues.map(({ sent }) => shares(sent));
  const theftStep =
    heist.drainBlock === null ? Infinity : heist.drainBlock - heist.fromBlock;
  return Array.from({ length: steps }, (_, step) => ({
    theft: Number(step >= theftStep),
    stETH: stETH[step],
    mETH: mETH[step],
    swapper: Number(stETH[step] > 0 || mETH[step] > 0),
    holder: cmETH[step],
    ...Object.fromEntries(
      moves.venues.map(({ id }, at) => [`venue-${id}`, venues[at][step]]),
    ),
    funded: share(funded[step], funded.at(-1)),
    primary: sends[0][step],
    consolidator: sends[1][step],
  }));
}

const sameState = (a, b) => Object.keys(a).every((key) => a[key] === b[key]);

// The first hour at which the Swap Consolidator's hourly balance has fallen to
// what it ends with, after the drain began; null if it never drains.
export function emptiedHour({
  hours,
  swapConsolidator,
  consolidatorDrainHour,
}) {
  const drainAt = hours.indexOf(consolidatorDrainHour);
  if (drainAt < 1) return null;
  const hourly = swapConsolidator.map(BigInt);
  const [before, after] = [hourly[drainAt - 1], hourly.at(-1)];
  const at = hourly.findIndex(
    (balance, index) =>
      index >= drainAt && share(before - balance, before - after) >= 1,
  );
  return at < 0 ? null : hours[at];
}

// The scrubber steps through these moments, not through equal slices of time:
// every block where the theft, a transfer or a dispersal send moved, then the
// hours that the hourly balances or the cited sources name. Block stops carry
// their block, never an interpolated time.
export function timelineModel(view, moves) {
  const { heist, dispersal, dispersalSummary: summary, outside } = view;
  const steps = heist.series.cold1.length;
  const { hours } = dispersal;
  const stops = [];
  const day = dayLabel(heistWindow.from_time);

  blockStates(view, moves).forEach((progress, step, states) => {
    if (step && sameState(progress, states[step - 1])) return;
    const block = heist.fromBlock + step;
    const isTheft = block === heist.drainBlock;
    stops.push({
      label: step
        ? `${day}, ${isTheft ? `about ${theftClock} UTC, ` : ""}block ${block}`
        : `${day} ${windowHour.slice(11)}:00 UTC`,
      day,
      clock: isTheft ? theftClock : "",
      block,
      blockStep: step,
      // The hourly samples are end-of-hour balances, so a time sits one hour
      // before the sample that shows it.
      hourIndex: hours.indexOf(windowHour) - 1 + (3 * step) / steps,
      progress,
    });
  });
  const ended = stops.at(-1).progress;

  // After the 3 hours: the hourly Swap Consolidator balance, and two dates
  // that Testril does not provide and their sources do.
  const hourly = dispersal.swapConsolidator.map(BigInt);
  const drainAt = hours.indexOf(dispersal.consolidatorDrainHour);
  const emptiedAt = hours.indexOf(emptiedHour(dispersal));
  const reportAt = hours.indexOf(outside.laundering.reportedOn);
  const recoveredAt = hours.indexOf(outside.cmethRecoveredAt);
  const before = drainAt > 0 ? hourly[drainAt - 1] : 0n;
  const drained = (at) =>
    drainAt < 0 || at < drainAt
      ? 0
      : share(before - hourly[at], before - hourly.at(-1));
  const later = new Set([recoveredAt, reportAt].filter((at) => at >= 0));
  if (emptiedAt >= 0)
    for (let at = drainAt; at <= emptiedAt; at++) later.add(at);
  for (const at of [...later].sort((a, b) => a - b)) {
    // The CEO report names a day, not an hour.
    const dateOnly = at === reportAt;
    stops.push({
      label: dateOnly
        ? dayLabel(hours[at])
        : `${dayLabel(hours[at])}, ${hours[at].slice(11)}:00 UTC hour`,
      day: dayLabel(hours[at]),
      clock: dateOnly ? "" : `${hours[at].slice(11)}:00`,
      block: null,
      blockStep: null,
      hourIndex: at,
      progress: {
        ...ended,
        cmeth: Number(recoveredAt >= 0 && at >= recoveredAt),
        later: drained(at),
        report: Number(reportAt >= 0 && at >= reportAt),
      },
    });
  }
  const weights = [summary.fromPrimaryReceiver, summary.fromSwapConsolidator];
  for (const stop of stops) {
    const { primary, consolidator } = stop.progress;
    stop.progress = {
      cmeth: 0,
      later: 0,
      report: 0,
      ...stop.progress,
      dispersed:
        (primary * weights[0] + consolidator * weights[1]) /
        (weights[0] + weights[1]),
    };
  }
  return { stops, events: eventsOf(stops) };
}

// The key events, each as of the first moment it is complete.
function eventsOf(stops) {
  const first = (test) => stops.findIndex((stop) => test(stop.progress));
  const theft = first((p) => p.theft);
  const swaps = [first((p) => p.swapper), first((p) => p.funded >= 1)];
  const dispersal = [
    first((p) => p.primary > 0),
    first((p) => p.primary >= 1 && p.consolidator >= 1),
  ];
  const cmeth = first((p) => p.cmeth);
  const emptied = first((p) => p.later >= 1);
  const report = first((p) => p.report);
  const events = [
    ["theft", "Theft", [theft, theft]],
    ["swaps", "Swaps", swaps],
    ["dispersal", "Dispersal", dispersal],
    ["cmeth", "cmETH recovered", [cmeth, cmeth]],
    ["later", "Swap Consolidator empties", [emptied, emptied]],
    ["report", "CEO report", [report, report]],
  ];
  return events
    .filter(([, , range]) => range.every((at) => at >= 0))
    .map(([id, name, [from, to]]) => {
      const [start, end] = [stops[from], stops[to]];
      const when = start.block
        ? start.clock
          ? `about ${start.clock}`
          : `blocks ${start.block}–${end.block}`
        : start.clock && `${start.clock} hour`;
      return { id, name, day: start.day, when, stop: to };
    });
}
