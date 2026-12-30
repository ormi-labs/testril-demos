const hourMs = 3600000;
const windowStart = "2025-02-21T00:00:00Z";
const windowEnd = "2025-03-01T00:00:00Z";
const hourKey = (ms) => new Date(ms).toISOString().slice(0, 13);

export const hours = [];
for (let t = Date.parse(windowStart); t < Date.parse(windowEnd); t += hourMs)
  hours.push(hourKey(t));
const hourIndex = new Map(hours.map((hour, index) => [hour, index]));

export const tokens = [
  {
    symbol: "stETH",
    address: "0xae7ab96520de3a18e5e111b5eaab095312d7fe84",
    source: {
      label: "Lido deployed contracts",
      url: "https://docs.lido.fi/deployed-contracts/",
    },
  },
  {
    symbol: "mETH",
    address: "0xd5f7838f5c461feff7fe49ea5ebaf7728bb0adfa",
    source: {
      label: "Mantle mETH Protocol docs",
      url: "https://docs.mantle.xyz/meth/components/smart-contracts/staking-meth",
    },
  },
  {
    symbol: "cmETH",
    address: "0xe6829d9a7ee3040e1276fa75293bde931859e8fa",
    source: {
      label: "Mantle cmETH Protocol docs",
      url: "https://docs.mantle.xyz/meth/components/smart-contracts/restaking-cmeth",
    },
  },
];
const tokenAddresses = tokens.map((token) => token.address);
const symbolOf = new Map(tokens.map((token) => [token.address, token.symbol]));

const etherscan = (label, address) => ({
  label: `Etherscan label "${label}"`,
  url: `https://etherscan.io/address/${address}`,
});
const fbi = {
  label: "FBI PSA250226 (per the FBI)",
  url: "https://www.ic3.gov/PSA/2025/PSA250226",
};
const timeline = {
  label: "Bybit security incident timeline",
  url: "https://www.bybit.com/en/learn/this-week-in-bybit/bybit-security-incident-timeline",
};

function wallet(id, label, address, ...extraSources) {
  return {
    id,
    label,
    short: label.replace(/^Bybit:? /, ""),
    address,
    sources: [etherscan(label, address), ...extraSources],
  };
}

export const wallets = [
  wallet(
    "cold-wallet-1",
    "Bybit: Cold Wallet 1",
    "0x1db92e2eebc8e0c075a02bea49a2935bcd2dfcf4",
    timeline,
  ),
  wallet(
    "exploiter-1",
    "Bybit Exploiter 1",
    "0x47666fab8bd0ac7003bce3f5c3585383f09486e2",
  ),
  wallet(
    "exploiter-2",
    "Bybit Exploiter 2",
    "0xa4b2fd68593b6f34e51cb9edb66e71c1b4ab449e",
    fbi,
  ),
  wallet(
    "exploiter-4",
    "Bybit Exploiter 4",
    "0x1542368a03ad1f03d96d51b414f4738961cf4443",
    fbi,
  ),
  wallet(
    "exploiter-5",
    "Bybit Exploiter 5",
    "0xdd90071d52f20e85c89802e5dc1ec0a7b6475f92",
    fbi,
  ),
  wallet(
    "exploiter-55",
    "Bybit Exploiter 55",
    "0xbdd077f651ebe7f7b3ce16fe5f2b025be2969516",
  ),
];
const walletOfAddress = new Map(
  wallets.map((entry) => [entry.address, entry.id]),
);
const [cold, firstExploiter] = wallets.map((entry) => entry.id);
export const untracked = {
  id: "untracked",
  label: "Untracked addresses",
  short: "Untracked",
};

const window = { from_time: windowStart, to_time: windowEnd };

export const binds = [
  ...wallets.map((entry) => ({
    name: `transfers-${entry.id}`,
    function_slug: "erc20.wallet_transfers",
    chain_id: 1,
    params: { wallet: entry.address, tokens: tokenAddresses },
    window,
    read: { chunk_hours: 1 },
  })),
  ...wallets.map((entry) => ({
    name: `token-balance-${entry.id}`,
    function_slug: "erc20.token_balance",
    chain_id: 1,
    params: {
      reads: { tokens: tokenAddresses, owners: [entry.address] },
      by: "hour",
    },
    window,
  })),
];
export const bindsAt = () => binds;
export const transferBinds = binds.filter(
  (bind) => bind.function_slug === "erc20.wallet_transfers",
);
export const tokenBalanceBinds = binds.filter(
  (bind) => bind.function_slug === "erc20.token_balance",
);

const unit = 10n ** 18n;
const group = (digits) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");

export function formatWhole(raw) {
  return group(((raw + unit / 2n) / unit).toString());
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

const listOf = (items) =>
  items.length < 2
    ? items.join("")
    : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
const amountsOf = (totals) =>
  listOf(
    tokens
      .filter((token) => totals[token.symbol] > 0n)
      .map((token) => `${formatWhole(totals[token.symbol])} ${token.symbol}`),
  );

export const transferKey = (row) => `${row.tx}:${row.log_index}`;

// Wallet rows say which side the other address is on; reads say which hour
// each block number belongs to.
export function placedTransfers({ rows, reads }) {
  return transferBinds.flatMap((bind) => {
    const id = walletOfAddress.get(bind.params.wallet);
    return rows[bind.name].map((row) => {
      const read = reads[bind.name].find(
        (candidate) =>
          row.block >= candidate.from_block && row.block < candidate.to_block,
      );
      if (!read)
        throw new Error(
          `${bind.name} has a transfer at block ${row.block} outside the window.`,
        );
      const counterparty = row.counterparty.toLowerCase();
      const own = bind.params.wallet;
      return {
        wallet: id,
        key: transferKey(row),
        hour: hourIndex.get(read.from_time.slice(0, 13)),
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

const zeros = () => Object.fromEntries(tokens.map((t) => [t.symbol, 0n]));

function columnsOf(flows) {
  const column = new Map([[cold, 0]]);
  const queue = [cold];
  for (const current of queue)
    for (const flow of flows)
      if (
        flow.from === current &&
        flow.to !== untracked.id &&
        !column.has(flow.to)
      ) {
        column.set(flow.to, column.get(current) + 1);
        queue.push(flow.to);
      }
  const deepest = Math.max(...column.values(), 1);
  return {
    column: (id) => column.get(id) ?? deepest,
    untracked: deepest + 1,
  };
}

function balancesOf(rows, bind) {
  const series = Object.fromEntries(
    tokens.map((token) => [token.symbol, hours.map(() => "0")]),
  );
  for (const row of rows[bind.name]) {
    const index = hourIndex.get(row.hour);
    const symbol = symbolOf.get(row.token.toLowerCase());
    if (index !== undefined && symbol) series[symbol][index] = row.balance;
  }
  return series;
}

export function shape(fetched) {
  const transfers = uniqueTransfers(placedTransfers(fetched));
  const flowTotals = new Map();
  for (const { from, to, token, value, hour } of transfers) {
    const [fromId, toId] = [from, to].map(
      (address) => walletOfAddress.get(address) ?? untracked.id,
    );
    if (fromId === untracked.id || fromId === toId) continue;
    const symbol = symbolOf.get(token);
    const key = `${fromId}>${toId}>${symbol}`;
    const flow = flowTotals.get(key) ?? {
      from: fromId,
      to: toId,
      symbol,
      byHour: {},
    };
    flow.byHour[hour] = (BigInt(flow.byHour[hour] ?? 0) + value).toString();
    flowTotals.set(key, flow);
  }
  const flows = [...flowTotals.values()];
  const layout = columnsOf(flows);
  const balances = tokenBalanceBinds.map((bind) =>
    balancesOf(fetched.rows, bind),
  );
  const view = {
    window: { from: windowStart, to: windowEnd },
    hours,
    tokens,
    wallets: wallets.map((entry, index) => ({
      ...entry,
      column: layout.column(entry.id),
      balances: balances[index],
    })),
    untracked: { ...untracked, column: layout.untracked },
    flows,
    transfers: transfers.length,
  };
  const firstHack = transfers
    .filter(
      (transfer) =>
        walletOfAddress.get(transfer.from) === cold &&
        walletOfAddress.get(transfer.to) === firstExploiter,
    )
    .map((transfer) => transfer.hour);
  view.hackHour = firstHack.length ? Math.min(...firstHack) : null;
  view.answer = answerLines(view);
  return view;
}

function totalsOf(flows, keep, [firstHour, lastHour]) {
  const totals = zeros();
  for (const flow of flows)
    if (keep(flow))
      for (const [hour, amount] of Object.entries(flow.byHour))
        if (Number(hour) >= firstHour && Number(hour) <= lastHour)
          totals[flow.symbol] += BigInt(amount);
  return totals;
}

function answerLines(view) {
  const last = hours.length - 1;
  const [first, second] = [cold, firstExploiter].map((id) =>
    wallets.find((entry) => entry.id === id),
  );
  const toFirstExploiter = (flow) =>
    flow.from === cold && flow.to === firstExploiter;
  const hackHour = view.hackHour ?? 0;
  const sentThen = amountsOf(
    totalsOf(view.flows, toFirstExploiter, [hackHour, hackHour]),
  );
  const sentInAll = amountsOf(
    totalsOf(view.flows, toFirstExploiter, [0, last]),
  );
  const out = totalsOf(view.flows, (flow) => flow.to === untracked.id, [
    0,
    last,
  ]);
  const held = zeros();
  for (const entry of view.wallets)
    for (const token of tokens)
      held[token.symbol] += BigInt(entry.balances[token.symbol][last]);
  return [
    view.hackHour === null
      ? `${first.label} sent nothing to ${second.label} in this window.`
      : `On ${hourLabel(hours[hackHour])}, ${first.label} sent ${sentThen} to ${second.label}.${sentThen === sentInAll ? "" : ` In the whole window it sent ${sentInAll}.`}`,
    `By the end of the window, the six trail addresses had sent ${amountsOf(out) || "nothing"} on to untracked addresses and still held ${amountsOf(held) || "nothing"}.`,
  ];
}
