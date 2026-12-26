import assert from "node:assert/strict";
import { Decimal } from "decimal.js";
import { exchanges, fetchMarket, plan } from "../dist/index.js";

if (process.env.RUN_LIVE_TESTS !== "1") {
  console.error("Public market tests require RUN_LIVE_TESTS=1");
  process.exit(1);
}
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
const markets = [],
  targets = [];
for (const exchange of exchanges) {
  const i = {
    exchange,
    symbol: symbols[exchange],
    market: exchange === "hyperliquid" ? "perp" : "spot",
  };
  try {
    const data = await fetchMarket(i);
    for (const field of ["mid", "tickSize", "lotSize"])
      assert.ok(new Decimal(data[field]).gt(0));
    assert.ok(new Decimal(data.minNotional).gte(0));
    const size = new Decimal(200)
      .div(data.mid)
      .toNearest(data.lotSize, Decimal.ROUND_UP)
      .toFixed();
    markets.push({ ...i, ...data });
    targets.push({ ...i, levels: [{ side: "buy", bps: 20, size }] });
    console.log(exchange, data);
  } catch {
    console.error(exchange + " keyless market check failed");
    process.exitCode = 1;
  }
}
assert.equal(markets.length, exchanges.length);
const actions = await plan({ targets }, { markets });
assert.equal(actions.length, exchanges.length);
assert.ok(actions.every((a) => a.action === "place"));
console.log("DRY RUN", actions);
