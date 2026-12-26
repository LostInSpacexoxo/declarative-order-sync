import { test, after } from "node:test";
import assert from "node:assert/strict";
import nock from "nock";
import { plan, fetchMarket, exchanges } from "../dist/index.js";
nock.disableNetConnect();
after(() => nock.enableNetConnect());
const symbols = {
  gateio: "BTC_USDT",
  kucoin: "BTC-USDT",
  coinbase: "BTC-USD",
  hyperliquid: "BTC",
  kraken: "XBTUSD",
  htx: "btcusdt",
  binance: "BTCUSDT",
  bybit: "BTCUSDT",
  okx: "BTC-USDT",
  bitget: "BTCUSDT",
};
const symbol = "BTCUSDT",
  product_id = "BTC-USD",
  instId = "BTC-USDT";
const tick = "0.1",
  lot = "0.00001";
const ku = (data) => ({ code: "200000", data });
const by = (data) => ({ retCode: 0, result: { list: [{ symbol, ...data }] } });
const ok = (data) => ({ code: "0", msg: "", data: [{ instId, ...data }] });
const bg = (data) => ({ code: "00000", data: [{ symbol, ...data }] });
const responses = {
  gateio: [
    {
      id: "BTC_USDT",
      quote: "USDT",
      trade_status: "tradable",
      precision: 1,
      amount_precision: 5,
      min_quote_amount: "1",
    },
    [{ currency_pair: "BTC_USDT", highest_bid: "99", lowest_ask: "101" }],
  ],
  kucoin: [
    ku({
      symbol: "BTC-USDT",
      quoteCurrency: "USDT",
      enableTrading: true,
      priceIncrement: tick,
      baseIncrement: lot,
      minFunds: "1",
    }),
    ku({ bestBid: "99", bestAsk: "101" }),
  ],
  coinbase: [
    {
      product_id,
      quote_currency_id: "USD",
      product_type: "SPOT",
      price_increment: tick,
      base_increment: lot,
      quote_min_size: "1",
    },
    {
      pricebook: {
        product_id,
        bids: [{ price: "99" }],
        asks: [{ price: "101" }],
      },
    },
  ],
  kraken: [
    {
      error: [],
      result: {
        XXBTZUSD: {
          altname: "XBTUSD",
          status: "online",
          quote: "ZUSD",
          lot_decimals: 5,
          tick_size: tick,
          costmin: "1",
        },
      },
    },
    { error: [], result: { XXBTZUSD: { b: ["99"], a: ["101"] } } },
  ],
  htx: [
    {
      status: "ok",
      data: [
        {
          symbol: "btcusdt",
          qc: "usdt",
          state: "online",
          pp: 1,
          ap: 5,
          minov: 1,
        },
      ],
    },
    { status: "ok", tick: { bid: [99], ask: [101] } },
  ],
  binance: [
    {
      symbols: [
        {
          symbol,
          status: "TRADING",
          quoteAsset: "USDT",
          filters: [
            { filterType: "PRICE_FILTER", tickSize: tick },
            { filterType: "LOT_SIZE", stepSize: lot, minQty: lot },
            { filterType: "NOTIONAL", minNotional: "1" },
          ],
        },
      ],
    },
    { symbol, bidPrice: "99", askPrice: "101" },
  ],
  bybit: [
    by({
      status: "Trading",
      quoteCoin: "USDT",
      priceFilter: { tickSize: tick },
      lotSizeFilter: { basePrecision: lot, minOrderAmt: "1" },
    }),
    by({ bid1Price: "99", ask1Price: "101" }),
  ],
  okx: [
    ok({
      state: "live",
      quoteCcy: "USDT",
      tickSz: tick,
      lotSz: lot,
      minSz: lot,
    }),
    ok({ bidPx: "99", askPx: "101" }),
  ],
  bitget: [
    bg({
      status: "online",
      quoteCoin: "USDT",
      pricePrecision: "1",
      quantityPrecision: "5",
      minTradeUSDT: "1",
    }),
    bg({ bidPr: "99", askPr: "101" }),
  ],
};
const meta = { universe: [{ name: "BTC", szDecimals: 5 }] };
const info = {
  meta,
  allPerpMetas: [meta],
  perpDexs: [null],
  spotMeta: { tokens: [], universe: [] },
  l2Book: { coin: "BTC", levels: [[{ px: "99" }], [{ px: "101" }]] },
};
test("public SDKs normalize ten quotes and rules into a multi-market preview", async (t) => {
  t.after(() => nock.cleanAll());
  const targets = [],
    markets = [];
  for (const exchange of exchanges) {
    const i = {
      exchange,
      market: exchange === "hyperliquid" ? "perp" : "spot",
      symbol: symbols[exchange],
    };
    const server = nock(/.*/);
    if (exchange === "hyperliquid")
      server
        .post("/info")
        .times(5)
        .reply(200, (_, b) => info[b.type]);
    else
      for (const response of responses[exchange])
        server.get(/.*/).reply(200, response);
    const data = await fetchMarket(i);
    server.done();
    assert.equal(data.mid, "100");
    assert.equal(data.tickSize, tick);
    assert.equal(data.lotSize, lot);
    assert.equal(
      data.minNotional,
      exchange === "okx" ? "0" : exchange === "hyperliquid" ? "10" : "1",
    );
    targets.push({ ...i, levels: [{ side: "buy", bps: 10, size: 1 }] });
    markets.push({ ...i, ...data });
  }
  const actions = await plan({ targets }, { markets });
  assert.equal(actions.length, 10);
  assert.ok(
    actions.every((a) => a.action === "place" && a.desired.price === "99.9"),
  );
});
