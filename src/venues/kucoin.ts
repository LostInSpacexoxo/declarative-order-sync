import { SpotClient, FuturesClient } from "kucoin-api";
import { check, market, type Instrument } from "../model.js";
import { row, usd, numeric, type Venue, type Credentials } from "./common.js";
export function kucoin(i: Instrument, c: Credentials): Venue {
  const { symbol } = i;
  const options = {
    apiKey: c.apiKey,
    apiSecret: c.apiSecret,
    apiPassphrase: c.apiPass,
  };
  const client =
    i.market === "spot" ? new SpotClient(options) : new FuturesClient(options);
  function data<T>(r: { code: string; data: T }) {
    check(r.code === "200000");
    return r.data;
  }
  return {
    async market() {
      if (client instanceof SpotClient) {
        const s = data(await client.getSymbol({ symbol }));
        check(s.symbol === symbol && s.enableTrading);
        usd(s.quoteCurrency);
        const q = data(await client.getTicker({ symbol }));
        return market(
          q.bestBid,
          q.bestAsk,
          s.priceIncrement,
          s.baseIncrement,
          s.minFunds,
          { minSize: s.baseMinSize },
        );
      }
      const s = data(await client.getSymbol({ symbol }));
      check(
        s.symbol === symbol &&
          s.status === "Open" &&
          !s.isInverse &&
          s.expireDate == null,
      );
      usd(s.quoteCurrency);
      const q = data(await client.getTicker({ symbol }));
      return market(q.bestBidPrice, q.bestAskPrice, s.tickSize, s.lotSize, 0, {
        multiplier: String(s.multiplier),
      });
    },
    async open() {
      // The SDK declares optional exchange filters as required. Omit both to count every side and type.
      const request = { symbol, status: "active", pageSize: 100 } as Parameters<
        FuturesClient["getOrders"]
      >[0];
      const page =
        client instanceof SpotClient
          ? data(
              await client.getHFActiveOrdersPaginated({
                symbol,
                pageSize: 100,
              }),
            )
          : data(await client.getOrders(request));
      check(
        page.totalNum === page.items.length,
        "Open order page may be incomplete",
      );
      return page.items.map((o) => {
        check(o.symbol === symbol);
        return row(i, o.id, o.clientOid, o.side, o.price, o.size, o.dealSize);
      });
    },
    async place(o, id) {
      const params = {
        symbol,
        side: o.side,
        type: "limit",
        price: o.price,
        clientOid: id,
      } as const;
      const r =
        client instanceof SpotClient
          ? data(await client.submitHFOrder({ ...params, size: o.size }))
          : data(
              await client.submitOrder({
                ...params,
                size: numeric(o.size),
                leverage: 1,
              }),
            );
      check(r.orderId);
    },
    async cancel(o) {
      if (client instanceof SpotClient)
        check(
          data(await client.cancelHFOrder({ symbol, orderId: o.id })).orderId,
        );
      else
        check(
          data(
            await client.cancelOrderById({ orderId: o.id }),
          ).cancelledOrderIds.includes(o.id),
        );
    },
  };
}
