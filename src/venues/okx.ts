import { RestClient } from "okx-api";
import { check, market, type Instrument } from "../model.js";
import {
  row,
  usd,
  complete,
  type Placement,
  type Venue,
  type Credentials,
} from "./common.js";
export function okx(i: Instrument, c: Credentials): Venue {
  const instId = i.symbol,
    spot = i.market === "spot";
  const client = new RestClient({
    apiKey: c.apiKey,
    apiSecret: c.apiSecret,
    apiPass: c.apiPass,
  });
  return {
    async market() {
      const info = (
        await client.getInstruments({
          instId,
          instType: spot ? "SPOT" : "SWAP",
        })
      ).find((s) => s.instId === instId);
      check(info && info.state === "live");
      usd(spot ? info.quoteCcy : info.settleCcy);
      if (!spot)
        check(
          info.ctType === "linear" && info.ctValCcy === instId.split("-")[0],
        );
      const [q] = await client.getTicker({ instId });
      check(q.instId === instId);
      return market(q.bidPx, q.askPx, info.tickSz, info.lotSz, 0, {
        minSize: info.minSz,
        multiplier: spot ? "1" : info.ctVal,
      });
    },
    async open() {
      return complete(
        await client.getOrderList({
          instType: spot ? "SPOT" : "SWAP",
          instId,
          limit: "100",
        }),
        100,
      ).map((o) => {
        check(o.instId === instId);
        return row(i, o.ordId, o.clOrdId, o.side, o.px, o.sz, o.accFillSz);
      });
    },
    place: (order, id) => placeMany([{ order, id }]),
    placeMany,
    cancel: (o) => cancelMany([o]),
    cancelMany,
  };

  async function placeMany(items: Placement[]) {
    const params = items.map(
      ({ order: o, id }) =>
        ({
          instId,
          tdMode: spot ? "cash" : "cross",
          side: o.side,
          ordType: "limit",
          sz: o.size,
          px: o.price,
          clOrdId: id,
        }) as const,
    );
    const results =
      items.length === 1
        ? await client.submitOrder(params[0])
        : await client.submitMultipleOrders(params);
    check(
      results.length === items.length &&
        results.every((r) => r.sCode === "0" && r.ordId),
    );
  }
  async function cancelMany(items: { id: string }[]) {
    const params = items.map((o) => ({ instId, ordId: o.id }));
    const results =
      items.length === 1
        ? await client.cancelOrder(params[0])
        : await client.cancelMultipleOrders(params);
    check(
      results.length === items.length &&
        results.every((r) => r.sCode === "0" && r.ordId),
    );
  }
}
