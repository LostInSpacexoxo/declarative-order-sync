import { RestClientV5 } from "bybit-api";
import { check, market, type Instrument } from "../model.js";
import { row, usd, type Venue, type Credentials } from "./common.js";

export function bybit(i: Instrument, c: Credentials): Venue {
  const { symbol } = i,
    category = i.market === "spot" ? "spot" : "linear";
  const client = new RestClientV5({ key: c.apiKey, secret: c.apiSecret });
  function result<T>(r: { retCode: number; result: T }) {
    check(r.retCode === 0);
    return r.result;
  }
  return {
    async market() {
      const info = result(
        await client.getInstrumentsInfo({ category, symbol }),
      ).list.find((s) => s.symbol === symbol);
      check(info && info.status === "Trading");
      usd(info.quoteCoin);
      if (category === "linear")
        check(
          "contractType" in info && info.contractType === "LinearPerpetual",
        );
      const lot = info.lotSizeFilter;
      const q =
        category === "spot"
          ? result(await client.getTickers({ category, symbol })).list[0]
          : result(await client.getTickers({ category, symbol })).list[0];
      check(q.symbol === symbol);
      return market(
        q.bid1Price,
        q.ask1Price,
        info.priceFilter.tickSize,
        "qtyStep" in lot ? lot.qtyStep : lot.basePrecision,
        "minOrderAmt" in lot ? lot.minOrderAmt : lot.minNotionalValue,
        { minSize: lot.minOrderQty },
      );
    },
    async open() {
      const page = result(
        await client.getActiveOrders({ category, symbol, limit: 50 }),
      );
      check(!page.nextPageCursor, "Open order page may be incomplete");
      return page.list.map((o) => {
        check(o.symbol === symbol);
        return row(i, o.orderId, o.orderLinkId, o.side, o.price, o.leavesQty);
      });
    },
    async place(o, id) {
      check(
        result(
          await client.submitOrder({
            category,
            symbol,
            side: o.side === "buy" ? "Buy" : "Sell",
            orderType: "Limit",
            qty: o.size,
            price: o.price,
            orderLinkId: id,
          }),
        ).orderId,
      );
    },
    async cancel(o) {
      check(
        result(await client.cancelOrder({ category, symbol, orderId: o.id }))
          .orderId,
      );
    },
  };
}
