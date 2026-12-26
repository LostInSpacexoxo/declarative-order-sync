import { SpotClient, FuturesClient } from "@siebly/htx-api";
import { check, market, step, type Instrument } from "../model.js";
import {
  complete,
  row,
  usd,
  numeric,
  type Venue,
  type Credentials,
} from "./common.js";

export function htx(i: Instrument, c: Credentials): Venue {
  const { symbol } = i,
    contract_code = symbol;
  const options = { apiKey: c.apiKey, apiSecret: c.apiSecret };
  const client =
    i.market === "spot" ? new SpotClient(options) : new FuturesClient(options);
  function data<T>(r: { status?: string; data: T }) {
    check(r.status === "ok");
    return r.data;
  }
  return {
    async market() {
      if (client instanceof SpotClient) {
        const r = await client.getMarketSymbolsSettings({ symbols: symbol });
        const s = r.data.find((s) => s.symbol === symbol);
        check(
          s && s.qc && s.state === "online" && s.pp != null && s.ap != null,
        );
        usd(s.qc);
        const q = (await client.getTicker({ symbol })).tick;
        return market(q.bid[0], q.ask[0], step(s.pp), step(s.ap), s.minov, {
          minSize: String(s.lominoa ?? s.minoa ?? 0),
        });
      }
      const s = data(
        await client.getLinearSwapContractInfo({ contract_code }),
      ).find((s) => s.contract_code === symbol);
      check(
        s &&
          s.contract_status === 1 &&
          symbol.endsWith("-USDT") &&
          s.business_type === "swap",
      );
      const q = (await client.getLinearSwapMarketBbo({ contract_code }))
        .ticks[0];
      check(q.contract_code === symbol);
      return market(q.bid[0], q.ask[0], s.price_tick, 1, 0, {
        multiplier: String(s.contract_size),
      });
    },
    async open() {
      if (client instanceof SpotClient)
        return complete(
          data(
            await client.getOpenOrders({
              "account-id": c.account,
              symbol,
              size: 100,
            }),
          ),
          100,
        ).map((o) => {
          check(o.symbol === symbol);
          return row(
            i,
            o.id,
            o["client-order-id"],
            o.type.split("-")[0],
            o.price,
            o.amount,
            o["filled-amount"],
          );
        });
      const page = data(
        await client.getLinearSwapIsolatedOpenOrders({
          contract_code,
          page_size: 50,
        }),
      );
      check(page.total_page <= 1, "Open order page may be incomplete");
      return page.orders.map((o) => {
        check(o.contract_code === symbol);
        return row(
          i,
          o.order_id_str,
          o.client_order_id,
          o.direction,
          o.price,
          o.volume,
          o.trade_volume,
        );
      });
    },
    async place(o, id) {
      if (client instanceof SpotClient) {
        check(c.account);
        check(
          data(
            await client.submitOrder({
              "account-id": c.account,
              symbol,
              type: o.side === "buy" ? "buy-limit" : "sell-limit",
              amount: o.size,
              price: o.price,
              "client-order-id": id,
            }),
          ),
        );
      } else
        check(
          data(
            await client.submitLinearSwapIsolatedOrder({
              contract_code,
              direction: o.side,
              offset: "open",
              volume: numeric(o.size),
              lever_rate: 1,
              order_price_type: "limit",
              price: o.price,
              client_order_id: numeric(id),
            }),
          ).order_id_str,
        );
    },
    async cancel(o) {
      if (client instanceof SpotClient)
        check(data(await client.cancelOrderById({ orderId: o.id, symbol })));
      else
        check(
          data(
            await client.cancelLinearSwapIsolatedOrder({
              contract_code,
              order_id: o.id,
            }),
          ).successes === o.id,
        );
    },
  };
}
