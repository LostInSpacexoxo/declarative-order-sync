import { SpotClient, DerivativesClient } from "@siebly/kraken-api";
import { check, market, step, type Instrument } from "../model.js";
import { row, usd, numeric, type Venue, type Credentials } from "./common.js";

export function kraken(i: Instrument, c: Credentials): Venue {
  const { symbol } = i,
    pair = symbol;
  const options = { apiKey: c.apiKey, apiSecret: c.apiSecret };
  const client =
    i.market === "spot"
      ? new SpotClient(options)
      : new DerivativesClient(options);
  return {
    async market() {
      if (client instanceof SpotClient) {
        const [s] = Object.values(
          (await client.getAssetPairs({ pair })).result,
        );
        check(
          s.altname === pair && s.status === "online",
          "Use the Kraken spot altname for an online pair",
        );
        usd(s.quote);
        const [q] = Object.values((await client.getTicker({ pair })).result);
        return market(
          q.b[0],
          q.a[0],
          s.tick_size ?? step(s.pair_decimals),
          step(s.lot_decimals),
          s.costmin ?? 0,
          { minSize: s.ordermin },
        );
      }
      const s = (await client.getInstruments()).instruments.find(
        (s) => s.symbol === symbol,
      );
      check(
        s?.tradeable &&
          symbol.startsWith("PF_") &&
          symbol.endsWith("USD") &&
          s.contractValueTradePrecision != null &&
          s.contractSize,
      );
      const q = (await client.getTicker({ symbol })).ticker;
      return market(
        q.bid,
        q.ask,
        s.tickSize,
        step(s.contractValueTradePrecision),
        0,
        { multiplier: String(s.contractSize) },
      );
    },
    async open() {
      if (client instanceof SpotClient)
        return Object.entries((await client.getOpenOrders()).result.open)
          .filter(([, o]) => o.descr.pair === pair)
          .map(([id, o]) =>
            row(
              i,
              id,
              o.cl_ord_id,
              o.descr.type,
              o.descr.price,
              o.vol,
              o.vol_exec,
            ),
          );
      return (await client.getOpenOrders()).openOrders
        .filter((o) => o.symbol === symbol)
        .map((o) =>
          row(
            i,
            o.order_id,
            o.cliOrdId,
            o.side,
            o.limitPrice ?? 0,
            o.unfilledSize,
          ),
        );
    },
    async place(o, id) {
      if (client instanceof SpotClient)
        check(
          (
            await client.submitOrder({
              pair,
              type: o.side,
              ordertype: "limit",
              price: o.price,
              volume: o.size,
              cl_ord_id: id,
            })
          ).result.txid?.length,
        );
      else
        check(
          ["placed", "filled", "partiallyFilled"].includes(
            (
              await client.submitOrder({
                symbol,
                side: o.side,
                orderType: "lmt",
                size: numeric(o.size),
                limitPrice: numeric(o.price),
                cliOrdId: id,
              })
            ).sendStatus.status,
          ),
        );
    },
    async cancel(o) {
      if (client instanceof SpotClient)
        check((await client.cancelOrder({ txid: o.id })).result.count === 1);
      else
        check(
          (await client.cancelOrder({ order_id: o.id })).cancelStatus.status ===
            "cancelled",
        );
    },
  };
}
