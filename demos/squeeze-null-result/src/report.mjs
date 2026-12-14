const publicAllocator = "0xfd32fa2ca22c76dd6e550706ad913fc6ce91c75d";
export const usdc = "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48";
export const signals = ["L2-curator", "naive-0.95"];
const horizon = 72;
const rearm = 24;
const minimumLead = 6;
const monthHours = 720;

export function metrics(raw) {
  const {
    episodes,
    followed,
    freezes,
    leads,
    eligibleHours,
    baseFollowed,
    controlEpisodes,
    controlHours,
  } = raw;
  const precision = episodes ? followed / episodes : 0;
  const baseRate = eligibleHours ? baseFollowed / eligibleHours : 0;
  const sorted = [...leads].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return {
    precision,
    recall: freezes ? leads.length / freezes : 0,
    baseRate,
    lift: baseRate ? precision / baseRate : 0,
    medianLead: sorted.length
      ? (sorted[middle] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2
      : null,
    controlRate: controlHours
      ? (controlEpisodes * monthHours) / controlHours
      : 0,
  };
}

export function conditions(curator, naive, coverage) {
  const l2 = metrics(curator);
  const baseline = metrics(naive);
  return {
    targetCount: curator.freezes >= 5,
    coverage: coverage.every(({ state, flow }) => state >= 0.9 && flow >= 0.9),
    caughtAcrossStressWindows:
      curator.stressCaught >= 5 && curator.stressWindows >= 2,
    recall: l2.recall >= 0.3,
    medianLead: l2.medianLead >= minimumLead,
    alwaysOn: curator.freezes > 0 && curator.alwaysOn / curator.freezes <= 0.25,
    lift: l2.lift >= 1.5 * baseline.lift,
    precision: l2.precision > baseline.precision,
    controlRate: l2.controlRate <= baseline.controlRate,
  };
}

function lowerBound(sorted, value) {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (sorted[middle] < value) low = middle + 1;
    else high = middle;
  }
  return low;
}

function marketRows(rows, markets, accept) {
  const grouped = new Map(markets.map((id) => [id, []]));
  for (const row of rows)
    if (grouped.has(row.market_id) && accept(row))
      grouped.get(row.market_id).push(row);
  for (const entries of grouped.values())
    entries.sort((a, b) => a.block - b.block);
  return grouped;
}

// Use the last state at or before each hour. Reallocations are netted by
// vault in the right-closed hour (previous block, current block].
function foldMarket(blocks, states, flows, firstEligibleHour) {
  const vaultFlows = Array.from({ length: blocks.length }, () => new Map());
  for (const row of flows) {
    const hour = lowerBound(blocks, row.block);
    if (hour === 0 || hour >= blocks.length) continue;
    const net = vaultFlows[hour];
    const amount = BigInt(row.supplied_assets) - BigInt(row.withdrawn_assets);
    net.set(row.vault, (net.get(row.vault) ?? 0n) + amount);
  }
  let index = 0;
  let state;
  return blocks.slice(0, -1).map((block, hour) => {
    while (index < states.length && states[index].block <= block)
      state = states[index++];
    const eligible = hour >= firstEligibleHour;
    const observed =
      eligible &&
      typeof state?.total_supply_assets === "string" &&
      typeof state.utilization === "string";
    return {
      eligible,
      supply: observed ? Number(state.total_supply_assets) / 1e6 : null,
      utilization: observed ? Number(state.utilization) / 1e18 : null,
      vaults: vaultFlows[hour],
      net:
        Number([...vaultFlows[hour].values()].reduce((a, b) => a + b, 0n)) /
        1e6,
    };
  });
}

function retreats(hours) {
  const vaults = new Map();
  return hours.map(({ eligible, supply, vaults: additions }, hour) => {
    const removals = hours[hour - rearm]?.vaults ?? [];
    for (const [vault, delta] of removals)
      vaults.set(vault, vaults.get(vault) - delta);
    for (const [vault, delta] of additions)
      vaults.set(vault, (vaults.get(vault) ?? 0n) + delta);
    if (!eligible) return false;
    if (supply === null) return null;
    // The first bucket ends one hour after the window starts.
    if (hour < rearm) return null;
    const net = Number([...vaults.values()].reduce((a, b) => a + b, 0n)) / 1e6;
    if (net > -Math.max(0.1 * supply, 500000)) return false;
    if ([...vaults.values()].filter((delta) => delta < 0n).length < 2)
      return false;

    // The tested 24 hours are excluded. With fewer than 168 prior hourly
    // observations the registered study uses the size-only fallback.
    const prior = hours
      .slice(Math.max(1, hour - rearm - monthHours + 1), hour - rearm + 1)
      .filter((entry) => entry.supply !== null);
    if (prior.length < 168) return true;
    const mean =
      prior.reduce((sum, entry) => sum + entry.net, 0) / prior.length;
    const sigma = Math.sqrt(
      prior.reduce((sum, entry) => sum + (entry.net - mean) ** 2, 0) /
        (prior.length - 1),
    );
    return net < mean - 3 * sigma;
  });
}

function freezeHours(hours) {
  const freezing = hours.map(({ eligible, utilization }) =>
    eligible && utilization === null ? null : utilization >= 0.99,
  );
  if (freezing.slice(0, 6).every(Boolean)) return null;
  const onsets = [];
  let last = -Infinity;
  for (let hour = 0; hour <= freezing.length - 6; hour++) {
    if (
      (hour === 0 || freezing[hour - 1] === false) &&
      hour - last >= 7 * 24 &&
      freezing.slice(hour, hour + 6).every(Boolean)
    ) {
      onsets.push(hour);
      last = hour;
    }
  }
  return onsets;
}

function startHours(flags) {
  const starts = [];
  let off = 0;
  for (const [hour, flag] of flags.entries()) {
    if (flag && off >= rearm) starts.push(hour);
    off = flag === false ? off + 1 : 0;
  }
  return starts;
}

function count(raw, window, hours, flags, freezes, span) {
  const starts = startHours(flags);
  raw.eligibleHours += hours.length;
  raw.freezes += freezes.length;
  raw.episodes += starts.length;
  raw.baseFollowed += hours.filter(
    (hour) => freezes[lowerBound(freezes, hour)] <= hour + horizon,
  ).length;
  if (window.control) {
    raw.controlHours += hours.length;
    raw.controlEpisodes += starts.length;
  }
  for (const start of starts) {
    if (freezes[lowerBound(freezes, start)] <= start + horizon) raw.followed++;
    else if (start + horizon >= span) raw.unresolved++;
  }
  for (const target of freezes) {
    const caught = starts[lowerBound(starts, target - minimumLead + 1) - 1];
    const late = starts[lowerBound(starts, target + 1) - 1];
    if (caught >= target - horizon) {
      raw.leads.push(target - caught);
      if (!window.control) {
        raw.stressCaught++;
        raw.windowsCaught.add(window.id);
      }
    } else if (late > target - minimumLead) raw.late++;
    else if (
      target >= horizon &&
      flags.slice(target - horizon, target + 1).every((flag) => flag === true)
    )
      raw.alwaysOn++;
  }
}

function counters() {
  return {
    episodes: 0,
    followed: 0,
    unresolved: 0,
    freezes: 0,
    eligibleHours: 0,
    baseFollowed: 0,
    controlHours: 0,
    controlEpisodes: 0,
    leads: [],
    late: 0,
    alwaysOn: 0,
    stressCaught: 0,
    windowsCaught: new Set(),
  };
}

export function recompute(windows, data) {
  const raw = Object.fromEntries(signals.map((signal) => [signal, counters()]));
  const coverage = [];
  for (const window of windows) {
    const { state, flows, flowCovered } = data[window.id];
    const complete = window.blocks.slice(0, -1).map(() => true);
    const states = marketRows(
      state,
      window.markets,
      (row) => row.loan_token.toLowerCase() === usdc,
    );
    const curatorFlows = marketRows(
      flows,
      window.markets,
      (row) => row.caller.toLowerCase() !== publicAllocator,
    );
    for (const market of window.markets) {
      const hours = foldMarket(
        window.blocks,
        states.get(market),
        curatorFlows.get(market),
        window.firstEligibleHour?.[market] ?? 0,
      );
      const freezes = freezeHours(hours);
      if (!freezes) continue;
      for (const [hour, entry] of hours.entries())
        if (entry.eligible && entry.supply === null) complete[hour] = false;
      const eligible = hours.flatMap((entry, hour) =>
        entry.supply === null ? [] : [hour],
      );
      count(
        raw[signals[0]],
        window,
        eligible,
        flowCovered ? retreats(hours) : hours.map(() => null),
        freezes,
        hours.length,
      );
      count(
        raw[signals[1]],
        window,
        eligible,
        hours.map(({ eligible, utilization }) =>
          eligible && utilization === null ? null : utilization >= 0.95,
        ),
        freezes,
        hours.length,
      );
    }
    coverage.push({
      state: complete.filter(Boolean).length / complete.length,
      flow: flowCovered ? 1 : 0,
    });
  }
  const summary = Object.fromEntries(
    signals.map((signal) => {
      const { windowsCaught, ...totals } = raw[signal];
      return [signal, { ...totals, stressWindows: windowsCaught.size }];
    }),
  );
  const verdict = conditions(
    summary[signals[0]],
    summary[signals[1]],
    coverage,
  );
  return {
    summary,
    coverage,
    conditions: verdict,
    usable: Object.values(verdict).every(Boolean),
  };
}

export function matchesRecording(result, recording) {
  return (
    signals.every((signal) => {
      const actual = result.summary[signal];
      const expected = recording.summary[signal];
      return Object.keys(expected).every((field) =>
        field === "leads"
          ? JSON.stringify([...actual.leads].sort((a, b) => a - b)) ===
            JSON.stringify(expected.leads)
          : actual[field] === expected[field],
      );
    }) &&
    Object.keys(recording.conditions).every(
      (key) => result.conditions[key] === recording.conditions[key],
    )
  );
}
