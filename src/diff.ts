import { randomBytes, randomInt } from "node:crypto";
import { getOrderIdPrefix } from "binance";
import { getOrderIdPrefix as htxPrefix } from "@siebly/htx-api";
import {
  D,
  check,
  generateLadder,
  instrument,
  key,
  openSchema,
  priceStep,
  targetSchema,
  type Instrument,
  type MarketData,
  type OpenOrder,
  type Order,
  type Target,
} from "./model.js";

function prefix({ exchange, market }: Instrument) {
  switch (exchange) {
    case "binance":
      return (
        "x-" +
        getOrderIdPrefix(market === "spot" ? "spot" : "usdm", "v3") +
        "dos-"
      );
    case "htx":
      return market === "spot" ? htxPrefix() + "dos-" : "367090";
    case "coinbase":
      return "cbnodedos-";
    case "gateio":
      return "t-dos-";
    case "hyperliquid":
      return "0x646f73";
    case "okx":
      return "dos0";
    default:
      return "dos-";
  }
}
export function clientId(i: Instrument) {
  const p = prefix(i);
  if (i.exchange === "htx" && i.market === "perp")
    return p + String(randomInt(1_000_000_000)).padStart(9, "0");
  return (
    p +
    randomBytes(
      i.exchange === "hyperliquid" ? 13 : i.exchange === "kraken" ? 7 : 10,
    ).toString("hex")
  );
}
export function owned(i: Instrument, id: string) {
  if (!id.startsWith(prefix(i))) return false;
  if (i.exchange === "hyperliquid") return /^0x[0-9a-f]{32}$/.test(id);
  if (i.exchange === "htx" && i.market === "perp") return /^\d{15}$/.test(id);
  if (i.exchange === "okx") return /^dos0[0-9a-f]{20}$/.test(id);
  return id.length > prefix(i).length;
}
export type Action = Instrument &
  (
    | { action: "keep" | "replace"; current: OpenOrder; desired: Order }
    | { action: "ignore" | "cancel"; current: OpenOrder }
    | { action: "place"; desired: Order }
  );
export function scoped(i: Instrument, orders: OpenOrder[]) {
  const rows = orders
    .map((o) => openSchema.parse(o))
    .filter((o) => key(o) === key(i));
  check(
    new Set(rows.map((o) => o.id)).size === rows.length,
    "Duplicate open order",
  );
  return rows;
}
export function diff(
  input: Target,
  data: MarketData,
  orders: OpenOrder[] = [],
): Action[] {
  const t = targetSchema.parse(input),
    { exchange, market, symbol, tolerance: tol } = t;
  const scope = instrument.parse({ exchange, market, symbol });
  const desired = generateLadder(t, data);
  const rows = scoped(scope, orders);
  const ours = rows.filter((o) => owned(scope, o.clientId));
  const within = (a: string, b: string, step: string, ticks = "0", bps = "0") =>
    new D(a)
      .sub(b)
      .abs()
      .lte(D.max(new D(step).mul(ticks), new D(b).mul(bps).div(10000)));
  const candidates = desired.map((d) =>
    ours.filter(
      (o) =>
        o.side === d.side &&
        within(
          o.price,
          d.price,
          priceStep(data, new D(d.price)).toFixed(),
          tol?.priceTicks,
          tol?.priceBps,
        ) &&
        within(o.size, d.size, data.lotSize, tol?.sizeTicks, tol?.sizeBps),
    ),
  );
  // Augment earlier matches so overlapping tolerance windows never force avoidable writes.
  const assigned = new Map<OpenOrder, number>();
  function match(n: number, seen: Set<OpenOrder>): boolean {
    for (const o of candidates[n]) {
      if (seen.has(o)) continue;
      seen.add(o);
      const prior = assigned.get(o);
      if (prior === undefined || match(prior, seen)) {
        assigned.set(o, n);
        return true;
      }
    }
    return false;
  }
  desired.forEach((_, n) => match(n, new Set()));
  const keep = new Map([...assigned].map(([o, n]) => [n, o]));
  const spare = ours.filter((o) => !assigned.has(o));
  const actions = desired.map((desired, n): Action => {
    const current = keep.get(n);
    if (current) return { ...scope, action: "keep", current, desired };
    const index = spare.findIndex((o) => o.side === desired.side);
    if (index >= 0)
      return {
        ...scope,
        action: "replace",
        current: spare.splice(index, 1)[0],
        desired,
      };
    return { ...scope, action: "place", desired };
  });
  for (const current of spare)
    actions.push({ ...scope, action: "cancel", current });
  for (const current of rows)
    if (!owned(scope, current.clientId))
      actions.push({ ...scope, action: "ignore", current });
  return actions;
}
