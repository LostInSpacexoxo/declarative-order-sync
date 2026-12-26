#!/usr/bin/env node
import { parseArgs } from "node:util";
import { readFile } from "node:fs/promises";
import { parse } from "yaml";
import { z } from "zod";
import {
  exchanges,
  feeNotice,
  plan,
  prune,
  sync,
  type Action,
  type SyncOptions,
} from "./index.js";
import {
  check,
  InputError,
  instrument,
  marketSchema,
  openSchema,
} from "./model.js";

const help = `declarative-order-sync 0.1.0

  plan --spec FILE [--open-orders FILE] [--markets FILE] [--format table|json]
  sync --spec FILE [--open-orders FILE] [--markets FILE] [--live]
       [--max-order-notional-usd N] [--max-notional-usd N] [--max-open-orders N]
  prune --exchange EX --symbol SYMBOL [--market spot|perp] [--open-orders FILE] [--live]
  exchanges

All previews default to table output. Use --format json for machine-readable actions.
Dry run by default. Without --open-orders a preview assumes no existing orders.
--markets supplies offline rules and mids. Live execution rejects fixtures.
${feeNotice}`;
function table(actions: Action[]) {
  const rows = [
    [
      "ACTION",
      "EXCHANGE",
      "MARKET",
      "SYMBOL",
      "SIDE",
      "CURRENT (price x size)",
      "DESIRED (price x size)",
      "ORDER ID",
    ],
  ];
  for (const a of actions) {
    const before = "current" in a ? a.current : undefined;
    const after = "desired" in a ? a.desired : undefined;
    rows.push([
      a.action,
      a.exchange,
      a.market,
      a.symbol,
      (before ?? after)!.side,
      before ? before.price + " x " + before.size : "-",
      after ? after.price + " x " + after.size : "-",
      before?.id ?? "-",
    ]);
  }
  const widths = rows[0].map((_, i) =>
    Math.max(...rows.map((r) => r[i].length)),
  );
  return rows
    .map((row) =>
      row
        .map((v, i) => v.padEnd(widths[i]))
        .join("  ")
        .trimEnd(),
    )
    .join("\n");
}
async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (
    !command ||
    command === "--help" ||
    command === "-h" ||
    args.includes("--help")
  )
    return console.log(help);
  if (command === "exchanges" && !args.length)
    return console.log(exchanges.join("\n"));
  check(
    ["plan", "sync", "prune"].includes(command),
    "Unknown command. See --help",
  );
  const str = { type: "string" } as const;
  const { values: v, tokens } = parseArgs({
    args,
    tokens: true,
    options: {
      format: str,
      "open-orders": str,
      exchange: str,
      symbol: str,
      market: str,
      spec: str,
      markets: str,
      live: { type: "boolean" },
      "max-order-notional-usd": str,
      "max-notional-usd": str,
      "max-open-orders": str,
    },
  });
  const allowed = [
    "format",
    "open-orders",
    ...(command === "prune"
      ? ["exchange", "symbol", "market"]
      : ["spec", "markets"]),
  ];
  if (command !== "plan") allowed.push("live");
  if (command === "sync")
    allowed.push(
      "max-order-notional-usd",
      "max-notional-usd",
      "max-open-orders",
    );
  check(
    Object.keys(v).every((k) => allowed.includes(k)),
    "Unsupported option. See --help",
  );
  check(
    new Set(tokens.map((t) => (t.kind === "option" ? t.name : ""))).size ===
      tokens.length,
    "Duplicate option",
  );
  const live = v.live === true,
    format = v.format ?? "table";
  check(format === "table" || format === "json", "Invalid format");
  if (live) {
    console.error("LIVE execution enabled. " + feeNotice);
    check(
      v.markets === undefined && v["open-orders"] === undefined,
      "Live mode rejects fixture data",
    );
  }
  const read = async (path: string) =>
    parse(await readFile(path, "utf8"), { maxAliasCount: 0 });
  const options: SyncOptions = { live };
  if (v["open-orders"] !== undefined)
    options.openOrders = z
      .array(openSchema)
      .parse(await read(v["open-orders"]));
  let actions: Action[];
  if (command === "prune") {
    const i = instrument.parse({
      exchange: v.exchange,
      symbol: v.symbol,
      market: v.market,
    });
    actions = await prune(i, options);
  } else {
    check(v.spec, "Missing --spec");
    if (v.markets !== undefined)
      options.markets = z.array(marketSchema).parse(await read(v.markets));
    const spec = await readFile(v.spec, "utf8");
    const count = v["max-open-orders"];
    options.limits = {
      maxOrderNotionalUsd: v["max-order-notional-usd"],
      maxNotionalUsd: v["max-notional-usd"],
      maxOpenOrders: count === undefined ? undefined : Number(count),
    };
    actions =
      command === "plan"
        ? await plan(spec, options)
        : await sync(spec, options);
  }
  if (format === "json") console.log(JSON.stringify(actions, null, 2));
  else {
    console.log(
      live ? "LIVE — requests acknowledged" : "DRY RUN — no orders sent",
    );
    console.log(table(actions));
    if (!actions.length) console.log("No orders in scope.");
  }
}
main().catch((e: unknown) => {
  const message =
    e instanceof InputError
      ? e.message
      : e instanceof z.ZodError
        ? "Invalid input at " + e.issues[0].path.join(".")
        : "Check options, files and syntax. See --help";
  console.error("Error: " + message);
  process.exitCode = 1;
});
