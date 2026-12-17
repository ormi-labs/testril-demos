"""Extract the public-RPC recording. Pass --verify to replay its study inputs in JS."""
import csv
import json
import subprocess
import sys
from bisect import bisect_left
from collections import defaultdict
from pathlib import Path

DEMO = Path(__file__).resolve().parents[1]
RESULTS = Path(sys.argv[1])
VERIFY = "--verify" in sys.argv[2:]
WINDOWS = {
    "C2": "Aug–Sep 2025 control",
    "W4": "Stream/Elixir · Nov 2025",
    "W5": "Resolv · Mar 2026",
    "C3": "Jul–Aug 2026 control",
    "W6": "Dec 2026 crash",
}
SIGNALS = ("L2-curator", "naive-0.95")
USDC = "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48"


def rows(name):
    with (RESULTS / f"{name}.csv").open() as file:
        yield from csv.DictReader(file)


def integer(value):
    return int(value.split(".")[0])


episodes = list(rows("episodes"))
targets = defaultdict(list)
for row in episodes:
    if row["row_type"] == "target" and row["target_type"] == "T":
        targets[row["window"], row["market_id"]].append(integer(row["target_hour"]))
for times in targets.values():
    times.sort()

hour_blocks = defaultdict(dict)
markets = defaultdict(set)
creation = defaultdict(dict)
eligible = defaultdict(int)
base_followed = 0
data = {window: {"state": [], "flows": []} for window in WINDOWS}
for row in rows("samples"):
    window, market = row["window"], row["market_id"]
    hour = integer(row["hour"])
    block = integer(row["block"])
    previous = hour_blocks[window].setdefault(hour, (row["hour_utc"], block))
    assert previous == (row["hour_utc"], block)
    markets[window].add(market)
    if row["pre_creation"] == "False":
        creation[window][market] = min(hour, creation[window].get(market, hour))
    if row["eligible"] == "True":
        eligible[window] += 1
        onsets = targets[window, market]
        index = bisect_left(onsets, hour)
        base_followed += index < len(onsets) and onsets[index] <= hour + 72 * 3600
    if VERIFY and row["supply_assets_raw"] and row["pre_creation"] == "False":
        supply = integer(row["supply_assets_raw"])
        borrow = integer(row["borrow_assets_raw"])
        data[window]["state"].append(dict(
            block=block, market_id=market, loan_token=USDC,
            total_supply_assets=str(supply), utilization=str(borrow * 10**18 // supply if supply else 0),
        ))

vaults = set()
for row in rows("flow_events"):
    vaults.add(row["vault"])
    if VERIFY:
        assets = row["assets_raw"]
        data[row["window"]]["flows"].append(dict(
            block=integer(row["block"]), market_id=row["market_id"], vault=row["vault"], caller=row["caller"],
            supplied_assets=assets if row["direction"] == "supply" else "0",
            withdrawn_assets=assets if row["direction"] == "withdraw" else "0",
        ))

coverage = {row["window"]: row for row in rows("coverage")}
by_window = {
    (row["window"], row["signal"]): row
    for row in rows("signal_metrics_by_window")
    if int(row["horizon_h"]) == 72
}


def window_counts(window, signal, freezes):
    events = [r for r in episodes if r["signal"] == signal and r["window"] == window
              and r["row_type"] == "signal_episode"]
    caught = [r for r in episodes if r["signal"] == signal and r["window"] == window
              and r["row_type"] == "T_signal_match" and r["classification"] == "caught"]
    counts = dict(
        freezes=freezes, caught=len(caught), episodes=len(events),
        followed=sum(r["followup"] == "followed" for r in events),
    )
    source = by_window[window, signal]
    for field, key in dict(freezes="T", caught="caught", episodes="episodes", followed="followed").items():
        assert counts[field] == int(source[key]), (window, signal, field)
    return counts


windows = []
for window, label in WINDOWS.items():
    grid = sorted(hour_blocks[window].items())
    assert all(hour == grid[0][0] + index * 3600 for index, (hour, _) in enumerate(grid))
    blocks = [block for _, (_, block) in grid]
    cov = coverage[window]
    assert len(markets[window]) == int(cov["selected_markets"])
    assert len(blocks) == int(cov["planned_hours"]) + 1
    windows.append(dict(
        id=window, label=label, control=window.startswith("C"),
        fromHour=grid[0][1][0], toHour=grid[-1][1][0],
        firstBlock=blocks[0], lastBlock=blocks[-1], blockCount=blocks[-1] - blocks[0],
        freezes=sum(len(onsets) for (name, _), onsets in targets.items() if name == window),
        markets=sorted(markets[window]), blocks=blocks,
        firstEligibleHour={market: (creation[window].get(market, grid[-1][0]) - grid[0][0]) // 3600
                           for market in sorted(markets[window])
                           if creation[window].get(market) != grid[0][0]},
        coverage=dict(state=float(cov["state_fraction"]), flow=float(cov["flow_fraction"])),
        signals={signal: window_counts(window, signal, sum(len(onsets) for (name, _), onsets in targets.items()
                                                         if name == window))
                 for signal in SIGNALS},
    ))

for window in windows:
    for signal in SIGNALS:
        assert window["signals"][signal]["freezes"] == window["freezes"], (window["id"], signal)
assert sum(w["freezes"] for w in windows) == 45
for signal in SIGNALS:
    assert sum(w["signals"][signal]["caught"] for w in windows) == sum(
        1 for r in episodes if r["signal"] == signal and r["row_type"] == "T_signal_match"
        and r["classification"] == "caught")
    assert sum(w["signals"][signal]["caught"] for w in windows if not w["control"]) == sum(
        w["signals"][signal]["caught"] for w in windows)
    assert sum(w["signals"][signal]["episodes"] for w in windows) == sum(
        1 for r in episodes if r["signal"] == signal and r["row_type"] == "signal_episode")

source_metrics = {row["signal"]: row for row in rows("signal_metrics") if int(row["horizon_h"]) == 72}
summary = {}
for signal in SIGNALS:
    events = [r for r in episodes if r["signal"] == signal and r["row_type"] == "signal_episode"]
    matches = [r for r in episodes if r["signal"] == signal and r["row_type"] == "T_signal_match"]
    caught = [r for r in matches if r["classification"] == "caught"]
    stress = [r for r in caught if r["window"].startswith("W")]
    counts = dict(
        episodes=len(events), followed=sum(r["followup"] == "followed" for r in events),
        unresolved=sum(r["followup"] == "unresolved" for r in events),
        freezes=sum(w["freezes"] for w in windows), eligibleHours=sum(eligible.values()),
        baseFollowed=base_followed, controlHours=sum(eligible[w["id"]] for w in windows if w["control"]),
        controlEpisodes=sum(r["window"].startswith("C") for r in events),
        leads=sorted(integer(r["lead_h"]) for r in caught),
        late=sum(r["classification"] == "too_late" for r in matches),
        alwaysOn=sum(r["classification"] == "always_on" for r in matches),
        stressCaught=len(stress), stressWindows=len({r["window"] for r in stress}),
    )
    source = source_metrics[signal]
    for field, key in dict(
        episodes="episodes", followed="followed", unresolved="unresolved_episodes", freezes="T",
        eligibleHours="eligible_market_hours", controlHours="control_market_hours",
        controlEpisodes="control_episodes", late="too_late", alwaysOn="always_on",
        stressCaught="caught_stress", stressWindows="stress_windows_caught",
    ).items():
        assert counts[field] == int(source[key]), (signal, field)
    assert abs(base_followed / counts["eligibleHours"] - float(source["base_rate"])) < 1e-12
    summary[signal] = counts

payload = dict(
    metadata=dict(
        kind="public-rpc",
        label="Computed from public-RPC data (historical backtest, 14 Dec 2026), pending a Testril-recorded run.",
        sources=["stage0b/REPORT.md"] + [f"stage0b/results/{name}.csv" for name in
                 ("signal_metrics", "signal_metrics_by_window", "coverage", "episodes", "samples", "flow_events")],
    ),
    windows=windows, vaults=sorted(vaults), summary=summary,
)
# Compute metrics and gate results with the same module used by the browser.
if VERIFY:
    for window in windows:
        data[window["id"]]["flowCovered"] = window["coverage"]["flow"] == 1
    payload["verificationRows"] = data
subprocess.run(["node", "scripts/write-recording.mjs"], cwd=DEMO, input=json.dumps(payload), text=True, check=True)
