// The flow graph at one hour: what each wallet holds, what each route has
// carried so far, and which routes moved funds in that very hour.
export function stateAt(view, hour, symbols) {
  const chosen = view.flows.filter((flow) => symbols.includes(flow.symbol));
  const routes = new Map();
  for (const flow of chosen) {
    const key = `${flow.from}>${flow.to}`;
    const route = routes.get(key) ?? {
      key,
      from: flow.from,
      to: flow.to,
      cumulative: {},
      thisHour: {},
      whole: {},
    };
    let cumulative = 0n;
    let whole = 0n;
    for (const [at, amount] of Object.entries(flow.byHour)) {
      whole += BigInt(amount);
      if (Number(at) <= hour) cumulative += BigInt(amount);
    }
    route.whole[flow.symbol] = whole;
    route.cumulative[flow.symbol] = cumulative;
    route.thisHour[flow.symbol] = BigInt(flow.byHour[hour] ?? 0);
    routes.set(key, route);
  }
  const sum = (amounts) =>
    Object.values(amounts).reduce((total, amount) => total + amount, 0n);
  const edges = [...routes.values()].map((route) => ({
    ...route,
    cumulativeTotal: sum(route.cumulative),
    wholeTotal: sum(route.whole),
    active: sum(route.thisHour) > 0n,
  }));
  const held = Object.fromEntries(
    view.wallets.map((wallet) => [
      wallet.id,
      Object.fromEntries(
        view.tokens.map((token) => [
          token.symbol,
          BigInt(wallet.balances[token.symbol][hour]),
        ]),
      ),
    ]),
  );
  const balances = Object.fromEntries(
    Object.entries(held).map(([id, amounts]) => [
      id,
      symbols.reduce((total, symbol) => total + amounts[symbol], 0n),
    ]),
  );
  return { edges, held, balances };
}
