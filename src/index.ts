import { z } from "zod";
import { isDeepStrictEqual } from "node:util";
import {
  D,
  check,
  InputError,
  instrument,
  key,
  limitsSchema,
  marketSchema,
  notional,
  openSchema,
  parseSpec,
  type Instrument,
  type Limits,
  type MarketData,
  type OpenOrder,
  type Spec,
} from "./model.js";
import { clientId, diff, owned, scoped, type Action } from "./diff.js";
import { creds, type Venue } from "./venues/common.js";
import { binance } from "./venues/binance.js";
import { bybit } from "./venues/bybit.js";
import { bitget } from "./venues/bitget.js";
import { coinbase } from "./venues/coinbase.js";
import { gateio } from "./venues/gateio.js";
import { htx } from "./venues/htx.js";
import { hyperliquid } from "./venues/hyperliquid.js";
import { kraken } from "./venues/kraken.js";
import { kucoin } from "./venues/kucoin.js";
import { okx } from "./venues/okx.js";

export {
  parseSpec,
  generateLadder,
  exchanges,
  type Exchange,
  type Target,
  type Instrument,
  type Limits,
  type MarketData,
  type OpenOrder,
  type Order,
  type Spec,
} from "./model.js";
export { diff, owned, type Action } from "./diff.js";
const factories = {
  binance,
  bybit,
  bitget,
  coinbase,
  gateio,
  htx,
  hyperliquid,
  kraken,
  kucoin,
  okx,
};
export const feeNotice =
  "@siebly/hyperliquid-api uses referral code SIEBLY and 0.1% builder-fee approval. The SDK may request approval automatically with a main wallet.";
export interface PreviewOptions {
  markets?: (Instrument & MarketData)[];
  openOrders?: OpenOrder[];
  limits?: Limits;
}
export interface SyncOptions extends PreviewOptions {
  live?: boolean;
}

async function safe<T>(
  i: Instrument,
  operation: string,
  fn: () => T | Promise<T>,
): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof InputError) throw err;
    // SDK errors can include the signed request and its headers.
    throw new InputError(i.exchange + " " + operation + " failed");
  }
}
function connect(i: Instrument, live: boolean) {
  return safe(i, "initialization", () =>
    factories[i.exchange](i, creds(i, live)),
  );
}
export async function fetchMarket(input: Instrument) {
  const i = instrument.parse(input),
    v = await connect(i, false);
  return safe(i, "market read", () => v.market());
}

type Batch = { i: Instrument; client: Venue; actions: Action[] };
// Limit native batches to 20 and serialize single-order SDK calls.
async function send<T>(
  items: T[],
  one: (item: T) => Promise<void>,
  many?: (items: T[]) => Promise<void>,
) {
  for (let pos = 0; pos < items.length;) {
    const chunk = items.slice(pos, pos + (many ? 20 : 1));
    if (many && chunk.length > 1) await many(chunk);
    else await one(chunk[0]);
    pos += chunk.length;
  }
}
async function execute(batches: Batch[]) {
  for (const { i, client, actions } of batches) {
    const removals = actions.flatMap((a) =>
      a.action === "cancel" || a.action === "replace" ? [a.current] : [],
    );
    for (const o of removals)
      check(
        key(i) === key(o) && owned(i, o.clientId),
        "Ownership check failed",
      );
    if (removals.length) {
      await safe(i, "cancellation", () =>
        send(removals, client.cancel, client.cancelMany),
      );
      const remaining = await safe(i, "cancellation verification", () =>
        client.open(),
      );
      const expected = new Map(
        actions.flatMap((a) =>
          a.action === "keep" || a.action === "ignore"
            ? [[a.current.id, a.current] as const]
            : [],
        ),
      );
      check(
        remaining.length === expected.size &&
          remaining.every((o) => isDeepStrictEqual(o, expected.get(o.id))),
        "Orders changed or cancellation pending. Re-plan before retrying.",
      );
    }
  }
  for (const { i, client, actions } of batches) {
    const adds = actions.flatMap((a) =>
      a.action === "place" || a.action === "replace"
        ? [{ order: a.desired, id: clientId(i) }]
        : [],
    );
    await safe(i, "placement", () =>
      send(adds, ({ order, id }) => client.place(order, id), client.placeMany),
    );
  }
}
function validateOptions(options: SyncOptions) {
  if (options.live === true)
    check(
      options.openOrders === undefined && options.markets === undefined,
      "Live mode rejects fixture data",
    );
}
async function reconcile(
  input: Spec | string,
  options: PreviewOptions,
  live: boolean,
) {
  const spec = parseSpec(input);
  const defaults = limitsSchema.parse({});
  const overrides = limitsSchema.partial().parse(options.limits ?? {});
  const limits = limitsSchema.parse(spec.limits ?? {});
  const maxOrder = D.min(
    overrides.maxOrderNotionalUsd ?? defaults.maxOrderNotionalUsd,
    defaults.maxOrderNotionalUsd,
    limits.maxOrderNotionalUsd,
  );
  const maxTotal = D.min(
    overrides.maxNotionalUsd ?? defaults.maxNotionalUsd,
    defaults.maxNotionalUsd,
    limits.maxNotionalUsd,
  );
  const maxCount = Math.min(
    overrides.maxOpenOrders ?? defaults.maxOpenOrders,
    defaults.maxOpenOrders,
    limits.maxOpenOrders,
  );
  if (live) for (const target of spec.targets) creds(target, true);
  const snapshots = options.markets?.map((s) => marketSchema.parse(s));
  if (snapshots)
    check(
      new Set(snapshots.map(key)).size === snapshots.length,
      "Duplicate market fixture",
    );
  const orders = z.array(openSchema).parse(options.openOrders ?? []);
  const batches: Batch[] = [];
  let total = new D(0);
  for (const target of spec.targets) {
    const { exchange, symbol, market } = target,
      i = { exchange, symbol, market };
    const client = await connect(i, live);
    const data = snapshots
      ? snapshots.find((s) => key(s) === key(i))
      : await safe(i, "market read", () => client.market());
    check(data, "Missing market fixture");
    const open = live
      ? await safe(i, "open orders", () => client.open())
      : orders;
    const actions = diff(target, data, open);
    check(
      actions.filter((a) => a.action !== "cancel").length <= maxCount,
      "Open order count exceeded",
    );
    for (const a of actions) {
      if (!("desired" in a)) continue;
      const desired = notional(a.desired, data);
      const exposure =
        a.action === "keep"
          ? D.max(desired, notional(a.current, data))
          : desired;
      check(exposure.lte(maxOrder), "Order notional exceeded");
      total = total.add(exposure);
      check(total.lte(maxTotal), "Total notional exceeded");
    }
    batches.push({ i, client, actions });
  }
  if (live) await execute(batches);
  return batches.flatMap((b) => b.actions);
}
export async function plan(
  input: Spec | string,
  options: PreviewOptions = {},
): Promise<Action[]> {
  return reconcile(input, options, false);
}
export async function sync(
  input: Spec | string,
  options: SyncOptions = {},
): Promise<Action[]> {
  validateOptions(options);
  return reconcile(input, options, options.live === true);
}
export async function prune(
  input: Instrument,
  options: Pick<SyncOptions, "live" | "openOrders"> = {},
): Promise<Action[]> {
  validateOptions(options);
  const i = instrument.parse(input),
    live = options.live === true;
  const client = await connect(i, live);
  const orders = live
    ? await safe(i, "open orders", () => client.open())
    : (options.openOrders ?? []);
  const actions = scoped(i, orders).map((current): Action => ({
    ...i,
    action: owned(i, current.clientId) ? "cancel" : "ignore",
    current,
  }));
  if (live) await execute([{ i, client, actions }]);
  return actions;
}
