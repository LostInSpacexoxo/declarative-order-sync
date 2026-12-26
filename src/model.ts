import { Decimal } from "decimal.js";
import { z } from "zod";
import { parse } from "yaml";

export const exchanges = [
  "gateio",
  "kucoin",
  "coinbase",
  "hyperliquid",
  "kraken",
  "htx",
  "binance",
  "bybit",
  "okx",
  "bitget",
] as const;
export type Exchange = (typeof exchanges)[number];
export const D = Decimal.clone({ precision: 100 });
export class InputError extends Error {}
export function check(
  value: unknown,
  message = "Invalid or incomplete SDK response",
): asserts value {
  if (!value) throw new InputError(message);
}
const quantity = z
  .union([
    z.number(),
    z
      .string()
      .regex(/^\d+(\.\d+)?$/)
      .max(50),
  ])
  .transform((v) => new D(v).toFixed())
  .refine(
    (v) => new D(v).gte(0) && new D(v).lte("1e18") && new D(v).dp() <= 24,
  );
const positive = quantity.refine((v) => new D(v).gt(0));
export const instrument = z.strictObject({
  exchange: z.enum(exchanges),
  symbol: z
    .string()
    .regex(/^[A-Za-z0-9@][A-Za-z0-9._/-]{0,49}$/)
    .refine((s) => !s.includes("..") && !s.includes("//")),
  market: z.enum(["spot", "perp"]).default("spot"),
});
const base = z.strictObject({ side: z.enum(["buy", "sell"]), size: positive });
const level = base.extend({ price: positive });
const tolerance = z.strictObject({
  priceTicks: quantity.optional(),
  sizeTicks: quantity.optional(),
  priceBps: quantity.optional(),
  sizeBps: quantity.optional(),
});
export const targetSchema = instrument.extend({
  levels: z
    .array(
      z.union([
        level,
        base.extend({ bps: quantity.refine((x) => new D(x).lt(10000)) }),
      ]),
    )
    .min(1)
    .max(100),
  tolerance: tolerance.optional(),
});
const rules = z.strictObject({
  mid: positive,
  tickSize: positive,
  lotSize: positive,
  minNotional: quantity,
  minSize: quantity.optional(),
  multiplier: positive.optional(),
  significantDigits: z.number().int().min(1).max(10).optional(),
});
export const marketSchema = instrument.extend(rules.shape);
export const openSchema = instrument.extend({
  id: z.string().min(1),
  clientId: z
    .string()
    .nullish()
    .transform((s) => s ?? ""),
  side: base.shape.side,
  price: quantity,
  size: quantity,
});
export const limitsSchema = z.strictObject({
  maxOrderNotionalUsd: positive.default("1000"),
  maxNotionalUsd: positive.default("5000"),
  maxOpenOrders: z.number().int().positive().max(100).default(20),
});
const specSchema = z.strictObject({
  targets: z.array(targetSchema).min(1).max(100),
  limits: limitsSchema.partial().optional(),
});
export type Instrument = z.output<typeof instrument>;
export type Target = z.input<typeof targetSchema>;
export type Spec = z.input<typeof specSchema>;
export type Order = z.output<typeof level>;
export type OpenOrder = z.output<typeof openSchema>;
export type MarketData = z.output<typeof rules>;
export type Limits = z.input<typeof limitsSchema>;
export function parseSpec(source: string | Spec) {
  const result = specSchema.parse(
    typeof source === "string" ? parse(source, { maxAliasCount: 0 }) : source,
  );
  check(
    new Set(result.targets.map(key)).size === result.targets.length,
    "Duplicate target",
  );
  return result;
}
export function key(i: Instrument) {
  return [i.exchange, i.market, i.symbol.toUpperCase()].join(":");
}
export function market(
  bid: unknown,
  ask: unknown,
  tickSize: unknown,
  lotSize: unknown,
  minNotional: unknown,
  extra: Partial<MarketData> = {},
): MarketData {
  const b = new D(positive.parse(bid)),
    a = new D(positive.parse(ask));
  check(a.gte(b), "Crossed quote");
  return rules.parse({
    mid: b.add(a).div(2).toFixed(),
    tickSize,
    lotSize,
    minNotional,
    ...extra,
  });
}
export function step(places: number | string) {
  return new D(10).pow(-Number(places)).toFixed();
}
export function notional(order: Order, data: MarketData) {
  return new D(order.price).mul(order.size).mul(data.multiplier ?? 1);
}
// Hyperliquid permits integer prices at any magnitude and limits fractional prices by significant digits.
export function priceStep(data: MarketData, price: Decimal) {
  if (!data.significantDigits) return new D(data.tickSize);
  return D.max(
    data.tickSize,
    D.min(1, step(data.significantDigits - 1 - price.e)),
  );
}
export function generateLadder(input: Target, marketData: MarketData): Order[] {
  const t = targetSchema.parse(input),
    data = rules.strip().parse(marketData);
  return t.levels.map((l) => {
    const buy = l.side === "buy";
    const raw =
      "price" in l
        ? new D(l.price)
        : new D(data.mid)
            .mul(new D(10000).add(new D(l.bps).mul(buy ? -1 : 1)))
            .div(10000);
    const tick = priceStep(data, raw);
    const price = raw
      .toNearest(tick, buy ? D.ROUND_FLOOR : D.ROUND_CEIL)
      .toFixed();
    const size = new D(l.size).toNearest(data.lotSize, D.ROUND_FLOOR).toFixed();
    const o = { side: l.side, price, size };
    check(
      new D(price).gt(0) &&
        new D(size).gt(0) &&
        new D(size).gte(data.minSize ?? 0) &&
        notional(o, data).gte(data.minNotional),
      "Order below instrument minimum",
    );
    return o;
  });
}
