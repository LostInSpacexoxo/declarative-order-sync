import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import nock from "nock";
import { sync, prune } from "../dist/index.js";
nock.disableNetConnect();
after(() => nock.enableNetConnect());
for (const field of ["KEY", "SECRET"])
  process.env["OKX_API_" + field] = randomBytes(32).toString("hex");
process.env.OKX_PASSPHRASE = randomBytes(16).toString("hex");
const i = { exchange: "okx", market: "spot", symbol: "BTC-USDT" };
const target = {
  ...i,
  levels: ["100", "99", "98"].map((price) => ({
    price,
    side: "buy",
    size: "1",
  })),
};
const spec = { targets: [target] };
const order = (id, px) => ({
  instId: i.symbol,
  ordId: id,
  clOrdId: "dos0" + id.repeat(20),
  side: "buy",
  px,
  sz: "1",
  accFillSz: "0",
});
const keep = order("1", "100");
const foreign = { ...order("4", "99"), clOrdId: "manual" };
const open = [keep, order("2", "90"), order("3", "80"), foreign];
const ok = (...data) => ({ code: "0", msg: "", data });
const pending = "/api/v5/trade/orders-pending";
const canceled = ok({ sCode: "0", ordId: "2" }, { sCode: "0", ordId: "3" });
function mock(t) {
  t.after(() => nock.cleanAll());
  return nock(/.*/)
    .get("/api/v5/public/instruments")
    .query(true)
    .reply(
      200,
      ok({
        instId: i.symbol,
        quoteCcy: "USDT",
        state: "live",
        tickSz: "0.01",
        lotSz: "1",
        minSz: "1",
      }),
    )
    .get("/api/v5/market/ticker")
    .query(true)
    .reply(200, ok({ instId: i.symbol, bidPx: "99", askPx: "101" }))
    .get(pending)
    .query(true)
    .reply(200, ok(...open));
}
test("live sync cancels only stale IDs, verifies and submits one attributed batch", async (t) => {
  const server = mock(t)
    .post(
      "/api/v5/trade/cancel-batch-orders",
      (b) => b.map((x) => x.ordId).join() === "2,3",
    )
    .reply(200, canceled)
    .get(pending)
    .query(true)
    .reply(200, ok(keep, foreign))
    .post(
      "/api/v5/trade/batch-orders",
      (b) =>
        b.map((x) => x.px).join() === "99,98" &&
        b.every(
          (x) => x.tag === "159881cb7207BCDE" && x.clOrdId.startsWith("dos0"),
        ),
    )
    .reply(200, ok({ sCode: "0", ordId: "5" }, { sCode: "0", ordId: "6" }));
  const actions = await sync(spec, { live: true });
  assert.deepEqual(
    actions.map((a) => a.action),
    ["keep", "replace", "replace", "ignore"],
  );
  server.done();
});
test("unconfirmed cancellation blocks all placements", async (t) => {
  const server = mock(t)
    .post("/api/v5/trade/cancel-batch-orders")
    .reply(200, canceled)
    .get(pending)
    .query(true)
    .reply(200, ok(...open));
  await assert.rejects(sync(spec, { live: true }), /pending/);
  server.done();
});
test("live prune cancels owned orders only", async (t) => {
  t.after(() => nock.cleanAll());
  const server = nock(/.*/)
    .get(pending)
    .query(true)
    .reply(200, ok(keep, foreign))
    .post("/api/v5/trade/cancel-order", (b) => b.ordId === "1")
    .reply(200, ok({ sCode: "0", ordId: "1" }))
    .get(pending)
    .query(true)
    .reply(200, ok(foreign));
  assert.deepEqual(
    (await prune(i, { live: true })).map((a) => a.action),
    ["cancel", "ignore"],
  );
  server.done();
});
test("limits stop writes before execution", async (t) => {
  const server = mock(t);
  await assert.rejects(
    sync(spec, { live: true, limits: { maxNotionalUsd: 200 } }),
    /notional/,
  );
  server.done();
});
