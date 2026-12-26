import {
  D,
  check,
  openSchema,
  type Instrument,
  type MarketData,
  type OpenOrder,
  type Order,
} from "../model.js";
export type Placement = { order: Order; id: string };
export interface Venue {
  market(): Promise<MarketData>;
  open(): Promise<OpenOrder[]>;
  placeMany?(items: Placement[]): Promise<void>;
  cancelMany?(items: OpenOrder[]): Promise<void>;
  place(order: Order, id: string): Promise<void>;
  cancel(order: OpenOrder): Promise<void>;
}
export function creds(i: Instrument, live: boolean) {
  function get(name: string) {
    if (!live) return undefined;
    const variable = i.exchange.toUpperCase() + "_" + name;
    const value = process.env[variable];
    check(value?.trim(), "Missing " + variable);
    return value;
  }
  if (i.exchange === "hyperliquid")
    return {
      privateKey: get("PRIVATE_KEY"),
      accountAddress: get("ACCOUNT_ADDRESS"),
    };
  return {
    apiKey: get("API_KEY"),
    apiSecret: get("API_SECRET"),
    apiPass: ["okx", "bitget", "kucoin"].includes(i.exchange)
      ? get("PASSPHRASE")
      : undefined,
    account:
      i.exchange === "htx" && i.market === "spot"
        ? get("ACCOUNT_ID")
        : undefined,
  };
}
export type Credentials = ReturnType<typeof creds>;
export function usd(quote: string) {
  check(
    ["USD", "USDT", "USDC", "ZUSD"].includes(quote.toUpperCase()),
    "Expected a USD, USDT or USDC instrument",
  );
}
export function numeric(value: string) {
  const n = Number(value);
  check(
    Number.isFinite(n) && new D(n).eq(value),
    "SDK numeric precision exceeded",
  );
  return n;
}
export function complete<T>(rows: T[], limit: number) {
  check(rows.length < limit, "Open order page may be incomplete");
  return rows;
}
export function row(
  i: Instrument,
  id: unknown,
  clientId: unknown,
  side: string,
  price: unknown,
  size: unknown,
  filled?: unknown,
) {
  check(
    typeof id === "string" || Number.isSafeInteger(id),
    "Missing or unsafe order ID",
  );
  const remaining =
    filled === undefined
      ? size
      : new D(String(size)).minus(String(filled)).toFixed();
  return openSchema.parse({
    ...i,
    id: String(id),
    clientId: clientId == null ? "" : String(clientId),
    side: side.toLowerCase(),
    price,
    size: remaining,
  });
}
