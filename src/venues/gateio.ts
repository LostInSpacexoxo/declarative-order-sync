import { RestClient } from "gateio-api";
import { D, check, market, step, type Instrument } from "../model.js";
import {
  row,
  usd,
  complete,
  numeric,
  type Venue,
  type Credentials,
} from "./common.js";

export function gateio(i: Instrument, c: Credentials): Venue {
  const { symbol } = i,
    spot = i.market === "spot",
    settle = "usdt";
  const client = new RestClient({ apiKey: c.apiKey, apiSecret: c.apiSecret });
  return {
    async market() {
      if (spot) {
        const s = await client.getSpotCurrencyPair({ currency_pair: symbol });
        check(
          s.id === symbol &&
            s.trade_status === "tradable" &&
            s.quote &&
            s.precision != null &&
            s.amount_precision != null,
        );
        usd(s.quote);
        const [q] = await client.getSpotTicker({ currency_pair: symbol });
        check(q.currency_pair === symbol);
        return market(
          q.highest_bid,
          q.lowest_ask,
          step(s.precision),
          step(s.amount_precision),
          s.min_quote_amount,
          { minSize: s.min_base_amount },
        );
      }
      const s = await client.getFuturesContract({ settle, contract: symbol });
      check(
        s.name === symbol &&
          symbol.endsWith("_USDT") &&
          !s.in_delisting &&
          s.quanto_multiplier &&
          s.order_size_min,
      );
      const [q] = await client.getFuturesTickers({ settle, contract: symbol });
      check(q.contract === symbol);
      return market(q.highest_bid, q.lowest_ask, s.order_price_round, 1, 0, {
        minSize: String(s.order_size_min),
        multiplier: s.quanto_multiplier,
      });
    },
    async open() {
      if (spot)
        return complete(
          await client.getSpotOrders({
            currency_pair: symbol,
            status: "open",
            account: "spot",
            limit: 100,
          }),
          100,
        ).map((o) => {
          check(o.currency_pair === symbol);
          return row(i, o.id, o.text, o.side, o.price, o.left);
        });
      return complete(
        await client.getFuturesOrders({
          settle,
          contract: symbol,
          status: "open",
          limit: 100,
        }),
        100,
      ).map((o) => {
        check(o.contract === symbol && o.left != null);
        return row(
          i,
          o.id,
          o.text,
          o.size > 0 ? "buy" : "sell",
          o.price,
          new D(o.left).abs().toFixed(),
        );
      });
    },
    async place(o, id) {
      const r = spot
        ? await client.submitSpotOrder({
            currency_pair: symbol,
            type: "limit",
            side: o.side,
            amount: o.size,
            price: o.price,
            text: id,
          })
        : await client.submitFuturesOrder({
            settle,
            contract: symbol,
            size: numeric(o.size) * (o.side === "buy" ? 1 : -1),
            price: o.price,
            text: id,
          });
      check(r.id);
    },
    async cancel(o) {
      const r = spot
        ? await client.cancelSpotOrder({
            currency_pair: symbol,
            order_id: o.id,
          })
        : await client.cancelFuturesOrder({ settle, order_id: o.id });
      check(r.id);
    },
  };
}
