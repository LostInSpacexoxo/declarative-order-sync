import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, generateKeyPairSync } from "node:crypto";
import nock from "nock";
import { exchanges, owned } from "../dist/index.js";
import { clientId } from "../dist/diff.js";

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
const signature = {
  gateio: "sign",
  kucoin: "kc-api-sign",
  coinbase: "authorization",
  kraken: "api-sign",
  bybit: "x-bapi-sign",
  okx: "ok-access-sign",
  bitget: "access-sign",
};
const sample = () => randomBytes(32).toString("hex");
function credentials(exchange) {
  const apiSecret =
    exchange === "coinbase"
      ? generateKeyPairSync("ec", {
          namedCurve: "prime256v1",
        }).privateKey.export({ format: "pem", type: "sec1" })
      : randomBytes(32).toString("base64");
  return {
    apiKey: sample(),
    apiSecret,
    apiPass: sample(),
    account: String(123),
    privateKey: "0x" + sample(),
    accountAddress: "0x" + sample().slice(0, 40),
  };
}
function response(ex, body, perp) {
  if (perp && ex === "kraken")
    return {
      result: "success",
      sendStatus: { status: "placed" },
      cancelStatus: { status: "cancelled" },
    };
  if (perp && ex === "htx")
    return { status: "ok", data: { order_id_str: "1", successes: "1" } };
  switch (ex) {
    case "kucoin":
      return {
        code: "200000",
        data: { orderId: "1", cancelledOrderIds: ["1"] },
      };
    case "coinbase":
      return { success: true, results: [{ success: true }] };
    case "kraken":
      return { error: [], result: { txid: ["1"], count: 1 } };
    case "htx":
      return { status: "ok", data: "1" };
    case "gateio":
      return { id: "1" };
    case "binance":
      return { orderId: 1 };
    case "bybit":
      return { retCode: 0, result: { orderId: "1" } };
    case "okx":
      return { code: "0", msg: "", data: [{ ordId: "1", sCode: "0" }] };
    case "bitget":
      return { code: "00000", data: { orderId: "1" } };
    case "hyperliquid": {
      if (body.type === "meta")
        return { universe: [{ name: "BTC", szDecimals: 5 }] };
      if (body.type === "allPerpMetas")
        return [{ universe: [{ name: "BTC", szDecimals: 5 }] }];
      if (body.type === "spotMeta")
        return {
          tokens: [
            { index: 0, name: "USDC", szDecimals: 6 },
            { index: 1, name: "WETH", szDecimals: 4 },
          ],
          universe: [{ name: "@1", tokens: [1, 0], index: 1 }],
        };
      if (body.type === "perpDexs") return [null];
      if (body.type === "l2Book")
        return { coin: body.coin, levels: [[{ px: "99" }], [{ px: "101" }]] };
      if (body.type === "maxBuilderFee") return 100;
      if (body.type === "userRole") return { role: "user" };
      const type = body.action?.type;
      return {
        status: "ok",
        response: {
          type,
          data: {
            statuses: [type === "order" ? { resting: { oid: 1 } } : "success"],
          },
        },
      };
    }
  }
}
function verifyAttribution(exchange, req, perp) {
  const { headers, body, params } = req;
  if (perp && exchange === "kraken") assert.ok(headers.authent);
  else if (signature[exchange]) assert.ok(headers[signature[exchange]]);
  switch (exchange) {
    case "binance":
      assert.ok(params.signature);
      break;
    case "gateio":
      assert.equal(headers["x-gate-channel-id"], "gateapinode");
      break;
    case "kucoin":
      assert.equal(
        headers["kc-api-partner"],
        perp ? "NODESDKFUTURES" : "NODESDK",
      );
      assert.ok(headers["kc-api-partner-sign"]);
      break;
    case "coinbase":
      assert.match(headers["user-agent"], /^cbnode\//);
      break;
    case "hyperliquid":
      assert.ok(body.signature.r && body.signature.s);
      break;
    case "kraken":
      assert.equal(params.broker, "AA56 N84G TOOP ELJQ");
      break;
    case "htx":
      assert.ok(params.Signature);
      break;
    case "bybit":
      assert.equal(headers["x-referer"], "bybitapinode");
      break;
    case "bitget":
      assert.equal(headers["x-channel-api-code"], "hbnni");
      break;
  }
}
const perps = {
  ...symbols,
  kucoin: "XBTUSDTM",
  kraken: "PF_XBTUSD",
  coinbase: "BTC-PERP-INTX",
  okx: "BTC-USDT-SWAP",
  htx: "BTC-USDT",
};
for (const exchange of exchanges)
  for (const market of ["spot", "perp"])
    test(
      exchange +
        " " +
        market +
        " signs placement and cancellation with SDK attribution",
      async (t) => {
        const perp = market === "perp";
        const i = {
          exchange,
          market,
          symbol: perp
            ? perps[exchange]
            : exchange === "hyperliquid"
              ? "@1"
              : symbols[exchange],
        };
        const id = clientId(i),
          calls = [];
        assert.ok(owned(i, id));
        assert.ok(!owned(i, "manual"));
        function reply(uri, body) {
          const params = {
            ...Object.fromEntries(
              new URL(uri, "https://mock.invalid").searchParams,
            ),
            ...(typeof body === "string"
              ? Object.fromEntries(new URLSearchParams(body))
              : body),
          };
          const headers = Object.fromEntries(
            Object.entries(this.req.headers).map(([k, v]) => [k, String(v)]),
          );
          calls.push({ params, headers, body, path: uri.split("?")[0] });
          return response(exchange, body, perp);
        }
        t.after(() => nock.cleanAll());
        nock(/.*/)
          .persist()
          .post(/.*/)
          .reply(200, reply)
          .delete(/.*/)
          .reply(200, reply);
        const adapter = (await import("../dist/venues/" + exchange + ".js"))[
          exchange
        ];
        const v = adapter(i, credentials(exchange));
        const order = { side: "buy", price: "100", size: "1" };
        try {
          if (exchange === "hyperliquid") await v.market();
          await v.place(order, id);
          await v.cancel({ ...i, ...order, id: "1", clientId: id });
        } catch (err) {
          assert.fail(
            "SDK failed " +
              err?.name +
              " " +
              calls.map((c) => c.path).join(","),
          );
        }
        let writes = calls;
        if (exchange === "hyperliquid") {
          const referral = calls.find(
            (c) => c.body.action?.type === "setReferrer",
          );
          assert.equal(referral.body.action.code, "SIEBLY");
          verifyAttribution(exchange, referral);
          writes = calls.filter((c) =>
            ["order", "cancel"].includes(c.body.action?.type),
          );
          assert.deepEqual(writes[0].body.action.builder, {
            b: "0x72f1ad41b790228c4bc4c08eb1e007bf6e4448c2",
            f: 100,
          });
        }
        assert.equal(writes.length, 2);
        for (const req of writes) verifyAttribution(exchange, req, perp);
        const [place, cancel] = writes;
        assert.ok(JSON.stringify(place.params).includes(id));
        assert.ok(
          cancel.path !== place.path ||
            exchange === "hyperliquid" ||
            ["binance", "gateio"].includes(exchange),
        );
        if (exchange === "okx")
          assert.equal(place.params.tag, "159881cb7207BCDE");
        if (exchange === "htx" && perp)
          assert.equal(place.params.channel_code, "AA8568bd0c");
        else if (exchange === "htx") assert.match(id, /^AA8568bd0cdos-/);
        if (exchange === "binance")
          assert.match(id, perp ? /^x-AmC1cKnhdos-/ : /^x-C5MUFJUJdos-/);
        if (exchange === "coinbase") assert.match(id, /^cbnodedos-/);
      },
    );
