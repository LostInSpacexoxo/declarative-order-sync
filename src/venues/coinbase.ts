import { CBAdvancedTradeClient } from "coinbase-api";
import { check, market, type Instrument } from "../model.js";
import { owned } from "../diff.js";
import { row, usd, type Venue, type Credentials } from "./common.js";
export function coinbase(i: Instrument, c: Credentials): Venue {
  const product_id = i.symbol;
  const client = new CBAdvancedTradeClient({
    apiKey: c.apiKey,
    apiSecret: c.apiSecret,
  });
  return {
    async market() {
      const s = await client.getPublicProduct({ product_id });
      check(
        s.product_id === product_id && !s.trading_disabled && !s.cancel_only,
      );
      usd(s.quote_currency_id);
      check(
        i.market === "spot"
          ? s.product_type === "SPOT"
          : s.future_product_details?.contract_expiry_type === "PERPETUAL",
      );
      const { pricebook: q } = await client.getPublicProductBook({
        product_id,
        limit: 1,
      });
      check(q.product_id === product_id);
      return market(
        q.bids[0].price,
        q.asks[0].price,
        s.price_increment || s.quote_increment,
        s.base_increment,
        s.quote_min_size,
        { minSize: s.base_min_size },
      );
    },
    async open() {
      const page = await client.getOrders({
        product_ids: [product_id],
        order_status: ["OPEN"],
      });
      check(page.has_next === false, "Open order page may be incomplete");
      return page.orders.map((o) => {
        check(
          o.product_id === product_id &&
            (i.market === "spot"
              ? o.product_type === "SPOT"
              : o.product_type === "FUTURE"),
        );
        const limit = o.order_configuration.limit_limit_gtc;
        check(limit || !owned(i, o.client_order_id));
        return row(
          i,
          o.order_id,
          o.client_order_id,
          o.side,
          limit?.limit_price ?? "0",
          limit?.base_size ?? "0",
          limit ? o.filled_size : undefined,
        );
      });
    },
    async place(o, id) {
      const r = await client.submitOrder({
        product_id,
        client_order_id: id,
        side: o.side === "buy" ? "BUY" : "SELL",
        order_configuration: {
          limit_limit_gtc: {
            base_size: o.size,
            limit_price: o.price,
            post_only: false,
          },
        },
      });
      check(r.success);
    },
    cancel: (o) => cancelMany([o]),
    cancelMany,
  };
  async function cancelMany(items: { id: string }[]) {
    const { results } = await client.cancelOrders({
      order_ids: items.map((o) => o.id),
    });
    check(results.length === items.length && results.every((r) => r.success));
  }
}
