import { MainClient, USDMClient } from "binance";
import { check, market, type Instrument } from "../model.js";
import { numeric, row, usd, type Venue, type Credentials } from "./common.js";

export function binance(i: Instrument, c: Credentials): Venue {
  const { symbol } = i,
    spot = i.market === "spot";
  const options = { api_key: c.apiKey, api_secret: c.apiSecret };
  const client = spot ? new MainClient(options) : new USDMClient(options);
  return {
    async market() {
      const info = (await client.getExchangeInfo()).symbols.find(
        (s) => s.symbol === symbol,
      );
      check(info && info.status === "TRADING");
      usd(info.quoteAsset);
      if (!spot)
        check("contractType" in info && info.contractType === "PERPETUAL");
      const filter = (type: string) =>
        info.filters.find((f) => f.filterType === type);
      const price = filter("PRICE_FILTER"),
        lot = filter("LOT_SIZE"),
        min = filter("NOTIONAL") ?? filter("MIN_NOTIONAL");
      check(price && "tickSize" in price && lot && "stepSize" in lot && min);
      const quote = await client.getSymbolOrderBookTicker({ symbol });
      check(!Array.isArray(quote) && quote.symbol === symbol);
      return market(
        quote.bidPrice,
        quote.askPrice,
        price.tickSize,
        lot.stepSize,
        "minNotional" in min
          ? min.minNotional
          : "notional" in min
            ? min.notional
            : undefined,
        { minSize: String(lot.minQty) },
      );
    },
    async open() {
      const orders =
        client instanceof MainClient
          ? await client.getOpenOrders({ symbol })
          : await client.getAllOpenOrders({ symbol });
      return orders.map((o) => {
        check(o.symbol === symbol);
        return row(
          i,
          o.orderId,
          o.clientOrderId,
          o.side,
          o.price,
          o.origQty,
          o.executedQty,
        );
      });
    },
    async place(o, id) {
      const r = await client.submitNewOrder({
        symbol,
        side: o.side === "buy" ? "BUY" : "SELL",
        type: "LIMIT",
        timeInForce: "GTC",
        quantity: numeric(o.size),
        price: numeric(o.price),
        newClientOrderId: id,
      });
      check(r.orderId);
    },
    async cancel(o) {
      check((await client.cancelOrder({ symbol, orderId: o.id })).orderId);
    },
  };
}
