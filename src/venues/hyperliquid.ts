import { RestClient } from "@siebly/hyperliquid-api";
import { check, market, step, type Instrument } from "../model.js";
import {
  row,
  usd,
  numeric,
  type Placement,
  type Venue,
  type Credentials,
} from "./common.js";

export function hyperliquid(i: Instrument, c: Credentials): Venue {
  const coin = i.symbol,
    spot = i.market === "spot";
  const client = new RestClient({
    privateKey: c.privateKey,
    accountAddress: c.accountAddress,
  });
  let asset: number | undefined;
  async function metadata() {
    if (spot) {
      const meta = await client.getSpotMetadata();
      const pair = meta.universe.find((p) => p.name === coin);
      check(pair);
      usd(meta.tokens[pair.tokens[1]].name);
      asset = 10000 + pair.index;
      return meta.tokens[pair.tokens[0]].szDecimals;
    }
    const meta = await client.getPerpMetadata();
    asset = meta.universe.findIndex((p) => p.name === coin);
    check(asset >= 0 && !meta.universe[asset].isDelisted);
    return meta.universe[asset].szDecimals;
  }
  return {
    async market() {
      const decimals = await metadata();
      const q = await client.getOrderBook({ coin });
      check(q.coin === coin);
      return market(
        q.levels[0][0].px,
        q.levels[1][0].px,
        step((spot ? 8 : 6) - decimals),
        step(decimals),
        10,
        { significantDigits: 5 },
      );
    },
    async open() {
      if (asset === undefined) await metadata();
      return (await client.getFrontendOpenOrders())
        .filter((o) => o.coin === coin)
        .map((o) =>
          row(
            i,
            o.oid,
            o.cloid,
            o.side === "B" ? "buy" : "sell",
            o.limitPx,
            o.sz,
          ),
        );
    },
    place: (order, id) => placeMany([{ order, id }]),
    placeMany,
    cancel: (o) => cancelMany([o]),
    cancelMany,
  };
  async function placeMany(items: Placement[]) {
    const a = asset;
    check(a !== undefined);
    const r = await client.submitOrder({
      orders: items.map(({ order: o, id }) => ({
        a,
        b: o.side === "buy",
        c: id,
        p: o.price,
        r: false,
        s: o.size,
        t: { limit: { tif: "Gtc" } },
      })),
    });
    check(
      r.status === "ok" &&
        r.response.data.statuses.length === items.length &&
        r.response.data.statuses.every(
          (status) =>
            typeof status === "object" &&
            ("resting" in status || "filled" in status),
        ),
    );
  }
  async function cancelMany(items: { id: string }[]) {
    const a = asset;
    check(a !== undefined);
    const r = await client.cancelOrders({
      cancels: items.map((o) => ({ a, o: numeric(o.id) })),
    });
    check(
      r.status === "ok" &&
        r.response.data.statuses.length === items.length &&
        r.response.data.statuses.every((s) => s === "success"),
    );
  }
}
