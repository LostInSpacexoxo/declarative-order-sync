import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
const fake = randomBytes(16).toString("hex");
function cli(...args) {
  return spawnSync(process.execPath, ["dist/cli.js", ...args], {
    encoding: "utf8",
    env: { BYBIT_API_KEY: fake },
    timeout: 15000,
  });
}
const spec = ["--spec", "examples/ladder.yaml"];
const fixtures = [
  "--markets",
  "examples/markets.json",
  "--open-orders",
  "examples/open.json",
];
test("offline help and exchange list", () => {
  assert.match(cli("--help").stdout, /Dry run/);
  assert.equal(cli("exchanges").stdout.trim().split("\n").length, 10);
});
test("offline CLI plan, sync, prune and caps", () => {
  const result = cli("plan", ...spec, ...fixtures, "--format", "json");
  assert.equal(result.status, 0);
  assert.deepEqual(
    JSON.parse(result.stdout).map((a) => a.action),
    ["keep", "replace", "place", "cancel", "ignore"],
  );
  assert.match(cli("sync", ...spec, ...fixtures).stdout, /DRY RUN/);
  assert.match(
    cli(
      "prune",
      "--exchange",
      "bybit",
      "--symbol",
      "BTCUSDT",
      ...fixtures.slice(2),
    ).stdout,
    /ignore/,
  );
  assert.match(
    cli("sync", ...spec, ...fixtures, "--max-notional-usd", "20").stderr,
    /notional exceeded/,
  );
});
test("live mode requires explicit intent and credentials and refuses snapshots", () => {
  for (const args of [
    ["plan", ...spec, "--live"],
    ["sync", ...spec, "--live", ...fixtures],
    ["sync", ...spec, "--live"],
  ]) {
    const result = cli(...args);
    assert.equal(result.status, 1);
    assert.ok(!(result.stdout + result.stderr).includes(fake));
    if (args[0] === "sync") assert.match(result.stderr, /SIEBLY.*0\.1%/);
  }
});
