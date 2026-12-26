import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseSpec,
  generateLadder,
  diff,
  plan,
  prune,
  sync,
} from "../dist/index.js";
const scope = { exchange: "bybit", symbol: "BTCUSDT", market: "spot" };
const data = {
  mid: "100.01",
  tickSize: "0.05",
  lotSize: "0.003",
  minNotional: "1",
};
const level = (price, size = "0.1", side = "buy") => ({ price, size, side });
const target = { ...scope, levels: [level("100")] };
const order = (id, price, clientId = "dos-" + id) => ({
  ...scope,
  id,
  clientId,
  ...level(price, "0.099"),
});
const spec = { targets: [target] };
const offline = { markets: [{ ...scope, ...data }] };
test("YAML bps and explicit levels round outward and floor size", () => {
  const t = parseSpec(
    'targets:\n - exchange: bybit\n   symbol: BTCUSDT\n   levels:\n    - {side: buy, bps: 10, size: 0.1}\n    - {side: sell, price: "100.001", size: "0.1"}',
  ).targets[0];
  assert.deepEqual(generateLadder(t, data), [
    level("99.9", "0.099"),
    level("100.05", "0.099", "sell"),
  ]);
  assert.throws(
    () => generateLadder({ ...target, levels: [level("1")] }, data),
    /minimum/,
  );
  assert.throws(() => parseSpec('{"targets":[]}'));
});
test("keeps within tolerance, ignores foreign and replaces only remaining matches", () => {
  const t = {
    ...scope,
    levels: [level("100"), level("99"), level("102", "0.1", "sell")],
    tolerance: { priceTicks: 1, sizeBps: 100 },
  };
  const open = [
    order("a", "99.95"),
    order("b", "97"),
    order("c", "96"),
    order("d", "99", "other-d"),
  ];
  assert.deepEqual(
    diff(t, data, open)
      .map((x) => x.action)
      .sort(),
    ["cancel", "ignore", "keep", "place", "replace"],
  );
  assert.equal(
    diff(t, data, [{ ...open[0], size: "0.0981" }])[0].action,
    "keep",
  );
  assert.equal(
    diff(t, data, [{ ...open[0], size: "0.097" }])[0].action,
    "replace",
  );
});
test("maximum one-to-one matching even for overlapping tolerances", () => {
  const t = {
    ...scope,
    levels: [level("100"), level("100.05")],
    tolerance: { priceBps: 6 },
  };
  assert.deepEqual(
    diff(t, data, [order("a", "100"), order("b", "99.95")]).map(
      (x) => x.action,
    ),
    ["keep", "keep"],
  );
});
test("caps check multiplier, aggregate, kept exposure and foreign count", async () => {
  await assert.rejects(
    plan(spec, { ...offline, limits: { maxOrderNotionalUsd: 9 } }),
    /notional/,
  );
  await assert.rejects(
    plan(
      {
        ...spec,
        targets: [{ ...target, levels: [level("100"), level("99")] }],
      },
      { ...offline, limits: { maxNotionalUsd: 15 } },
    ),
    /notional/,
  );
  await assert.rejects(
    plan(spec, { markets: [{ ...scope, ...data, multiplier: "1000" }] }),
    /notional/,
  );
  await assert.rejects(
    plan(spec, {
      ...offline,
      openOrders: [order("a", "2", "")],
      limits: { maxOpenOrders: 1 },
    }),
    /count/,
  );
  await assert.rejects(
    plan(
      { targets: [{ ...target, tolerance: { priceTicks: 2 } }] },
      {
        ...offline,
        openOrders: [order("a", "100.1")],
        limits: { maxOrderNotionalUsd: 9.901 },
      },
    ),
    /notional/,
  );
});
test("dry by default and prune scopes ownership", async () => {
  assert.equal((await sync(spec, offline))[0].action, "place");
  const openOrders = [
    order("1", "1"),
    order("2", "2", "manual"),
    { ...order("3", "3"), symbol: "ETHUSDT" },
  ];
  assert.deepEqual(
    (await prune(scope, { openOrders })).map((x) => x.action),
    ["cancel", "ignore"],
  );
  await assert.rejects(sync(spec, { live: true, ...offline }), /fixture/);
  await assert.rejects(prune(scope, { live: true, openOrders }), /fixture/);
});
test("spec caps cannot be relaxed by options", async () => {
  await assert.rejects(
    plan(
      { ...spec, limits: { maxOrderNotionalUsd: 5 } },
      { ...offline, limits: { maxOrderNotionalUsd: 100 } },
    ),
    /notional/,
  );
});
test("significant digit tick rounding and tolerance agree", () => {
  const t = {
    ...target,
    levels: [level("1234.588")],
    tolerance: { priceTicks: 1 },
  };
  const rules = { ...data, tickSize: "0.0001", significantDigits: 5 };
  assert.deepEqual(generateLadder(t, rules), [level("1234.5", "0.099")]);
  assert.equal(diff(t, rules, [order("a", "1234.6")])[0].action, "keep");
});
test("duplicate targets and fixtures fail closed", async () => {
  assert.throws(() => parseSpec({ targets: [target, target] }), /Duplicate/);
  await assert.rejects(
    plan(spec, { markets: [...offline.markets, ...offline.markets] }),
    /Duplicate/,
  );
});
