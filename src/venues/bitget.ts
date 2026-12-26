import { RestClientV2 } from "bitget-api";
import { D, check, market, step, type Instrument } from "../model.js";
import { row, usd, complete, type Venue, type Credentials } from "./common.js";
export function bitget(i: Instrument, c: Credentials): Venue {
  const { symbol } = i,
    spot = i.market === "spot",
    productType = "USDT-FUTURES";
  const client = new RestClientV2({
    apiKey: c.apiKey,
    apiSecret: c.apiSecret,
    apiPass: c.apiPass,
  });
  function data<T>(r: { code: string; data: T }) {
    check(r.code === "00000");
    return r.data;
  }
  return {
    async market() {
      if (spot) {
        const s = data(await client.getSpotSymbolInfo({ symbol })).find(
          (s) => s.symbol === symbol,
        );
        check(s && s.status === "online");
        usd(s.quoteCoin);
        const q = data(await client.getSpotTicker({ symbol }))[0];
        check(q.symbol === symbol);
        return market(
          q.bidPr,
          q.askPr,
          step(s.pricePrecision),
          step(s.quantityPrecision),
          s.minTradeUSDT,
          { minSize: s.minTradeAmount },
        );
      }
      const s = data(
        await client.getFuturesContractConfig({ symbol, productType }),
      ).find((s) => s.symbol === symbol);
      check(s && s.symbolType === "perpetual" && s.symbolStatus === "normal");
      usd(s.quoteCoin);
      const q = data(await client.getFuturesTicker({ symbol, productType }))[0];
      check(q.symbol === symbol);
      return market(
        q.bidPr,
        q.askPr,
        new D(step(s.pricePlace)).mul(s.priceEndStep).toFixed(),
        s.sizeMultiplier,
        s.minTradeUSDT,
        { minSize: s.minTradeNum },
      );
    },
    async open() {
      const list = spot
        ? data(await client.getSpotOpenOrders({ symbol, limit: "100" }))
        : data(
            await client.getFuturesOpenOrders({
              symbol,
              productType,
              limit: "100",
            }),
          ).entrustedList;
      return complete<NonNullable<typeof list>[number]>(
        list === null ? [] : list,
        100,
      ).map((o) => {
        check(o.symbol === symbol);
        return row(
          i,
          o.orderId,
          o.clientOid,
          o.side,
          "price" in o ? o.price : o.basePrice,
          o.size,
          o.baseVolume,
        );
      });
    },
    async place(o, id) {
      const params = {
        symbol,
        ...o,
        orderType: "limit",
        force: "gtc",
        clientOid: id,
      } as const;
      const r = spot
        ? data(await client.spotSubmitOrder(params))
        : data(
            await client.futuresSubmitOrder({
              ...params,
              productType,
              marginCoin: "USDT",
              marginMode: "crossed",
            }),
          );
      check(r.orderId);
    },
    async cancel(o) {
      const r = spot
        ? data(await client.spotCancelOrder({ symbol, orderId: o.id }))
        : data(
            await client.futuresCancelOrder({
              symbol,
              productType,
              orderId: o.id,
            }),
          );
      check(r.orderId);
    },
  };
}
