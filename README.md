# declarative-order-sync

```sh
npm install declarative-order-sync
npx declarative-order-sync --help
```

**Dry run by default.** Preview spot and perpetual limit ladders on ten exchanges from Node.js 20+ or the command line. Only `sync` and `prune` with `--live` can write orders.

**Hyperliquid fee notice** — `@siebly/hyperliquid-api` uses referral code **SIEBLY** and **0.1% builder-fee approval**. The SDK can set the referral and request approval automatically when the main wallet signs. An API wallet cannot grant approval. Review those effects before using live mode. The CLI repeats this notice on stderr.

To install from GitHub instead, run

```sh
npm install github:LostInSpacexoxo/declarative-order-sync
```

## Preview all five actions offline

The package includes the [example files](examples/). From an npm installation, copy them into a new directory and run

```sh
cp -R node_modules/declarative-order-sync/examples ./examples
npx declarative-order-sync plan --spec examples/ladder.yaml --markets examples/markets.json --open-orders examples/open.json
```

```text
DRY RUN — no orders sent
ACTION   EXCHANGE  MARKET  SYMBOL   SIDE  CURRENT (price x size)  DESIRED (price x size)  ORDER ID
keep     bybit     spot    BTCUSDT  buy   99900 x 0.001           99900 x 0.001           1
replace  bybit     spot    BTCUSDT  sell  101000 x 0.001          100100 x 0.001          2
place    bybit     spot    BTCUSDT  buy   -                       98000 x 0.001           -
cancel   bybit     spot    BTCUSDT  sell  102000 x 0.001          -                       3
ignore   bybit     spot    BTCUSDT  buy   98000 x 0.001           -                       4
```

Order 4 has the desired price and size, but it belongs to another tool. The planner leaves it alone and proposes a new owned order. A match always consumes exactly one owned order.

## CLI

```sh
npx declarative-order-sync exchanges
npx declarative-order-sync plan --spec examples/ladder.yaml --format json
npx declarative-order-sync sync --spec examples/ladder.yaml --open-orders examples/open.json --max-notional-usd 400 --max-open-orders 5
npx declarative-order-sync prune --exchange bybit --symbol BTCUSDT --open-orders examples/open.json
```

- `plan` and `sync` fetch public quotes and rules through the SDKs unless you supply `--markets FILE`. No keys are needed for previews.
- `--open-orders FILE` supplies a preview snapshot. **Without one, a preview assumes zero open orders**, including for `prune`. Preview commands never read the private account.
- `--format table` is the default. `--format json` prints an array of actions with scope, current order and/or desired order. Errors go to stderr.
- `prune` targets one exchange, native symbol and market. Use `--market perp` for perpetuals. The default is `spot`.

The last command prints

```text
DRY RUN — no orders sent
ACTION  EXCHANGE  MARKET  SYMBOL   SIDE  CURRENT (price x size)  DESIRED (price x size)  ORDER ID
cancel  bybit     spot    BTCUSDT  buy   99900 x 0.001           -                       1
cancel  bybit     spot    BTCUSDT  sell  101000 x 0.001          -                       2
cancel  bybit     spot    BTCUSDT  sell  102000 x 0.001          -                       3
ignore  bybit     spot    BTCUSDT  buy   98000 x 0.001           -                       4
```

### Live execution

**These commands can place or cancel real orders.** Review your own spec, account configuration, trading permissions and limits first. Live mode requires credentials for every target, reads current private orders and rejects both fixture flags.

```sh
npx declarative-order-sync sync --spec my-ladder.yaml --max-order-notional-usd 100 --max-notional-usd 400 --max-open-orders 5 --live
npx declarative-order-sync prune --exchange bybit --symbol BTCUSDT --market spot --live
```

The planner checks every target before writing. It sends cancellations first, verifies the remaining open orders, then places missing levels. A replacement cancels the old order and places a new one. OKX and Hyperliquid use native batches of up to 20 changes, as do Coinbase cancellations. Other calls run sequentially. There is no cancel-all request.

A sync is a single pass. Orders can fill immediately. Accounts can change between reads and writes, and batches across venues are **not atomic**. Run one writer per account and instrument. A rejected request, incomplete order page or unconfirmed cancellation stops the run. Earlier writes may have succeeded. Check the account and plan again before retrying. An acknowledgement does not guarantee an open order or a fill.

## Spec and snapshots

JSON and YAML accept the same fields. Use quoted decimals for exact values. Each target has a unique exchange, market and native symbol. Specify one or more levels. Each level has a side, size, and exactly one of `price` or `bps`.

```yaml
limits:
  maxOrderNotionalUsd: 200
  maxNotionalUsd: 600
  maxOpenOrders: 5
targets:
  - exchange: bybit
    symbol: BTCUSDT
    market: spot
    tolerance: {priceTicks: 1, sizeBps: 5}
    levels:
      - {side: buy, bps: 10, size: "0.001"}
      - {side: sell, bps: 10, size: "0.001"}
  - exchange: hyperliquid
    symbol: BTC
    market: perp
    levels:
      - {side: buy, price: "95000", size: "0.001"}
```

- The mid is the mean of best bid and ask. An offset of 10 bps buys 0.1% below mid or sells 0.1% above mid. Offsets range from 0 to less than 10,000.
- Decimal arithmetic rounds buy prices down, sell prices up and sizes down. The planner rejects zero sizes and violations of reported minimums. A zero `minNotional` indicates no separate quote minimum in the rule mapping. Size minimums still apply. Hyperliquid uses a $10 minimum and a significant-digit price rule.
- Tolerances default to zero. Set `priceTicks`, `priceBps`, `sizeTicks` or `sizeBps`. For each dimension the larger allowance applies, inclusive, using the desired value for bps and lot size for size ticks. Both dimensions must match on the same side. The planner maximizes the number of kept orders, then pairs unmatched same-side levels for replacement.
- `--markets` accepts an array of instruments with `mid`, `tickSize`, `lotSize`, `minNotional` and optional `minSize`, `multiplier` and `significantDigits`. See [markets.json](examples/markets.json).
- `--open-orders` accepts an array with `exchange`, `symbol`, optional `market`, exchange order `id` as a string, optional `clientId`, `side`, `price` and remaining `size`. Missing client IDs are foreign. See [open.json](examples/open.json).

### Limits and ownership

| Ceiling | Spec field | CLI override |
| --- | --- | --- |
| $1,000 per order | `maxOrderNotionalUsd` | `--max-order-notional-usd` |
| $5,000 across all targets | `maxNotionalUsd` | `--max-notional-usd` |
| 20 resulting open orders per exchange, market and symbol | `maxOpenOrders` | `--max-open-orders` |

The lowest applicable limit wins. The count includes foreign orders. Ladder exposure sums price × size × contract multiplier, using the larger of desired and retained exposure on keeps. USD, USDC and USDT count at parity. The limits exclude balances, existing positions, fees and foreign order value. They do not measure liquidation risk.

**Reserve the ownership prefixes for this tool.** Recognition relies on client IDs. Another application using the same marker can be mistaken for this tool. New orders use a random suffix to avoid reusing filled order IDs. Most venues use `dos-`. Gate.io uses `t-dos-`, Coinbase uses `cbnodedos-`, and Binance and HTX spot retain their SDK prefixes before `dos-`. OKX uses `dos0` plus 20 hex digits, Hyperliquid uses `0x646f73` plus 26 hex digits, and HTX perpetuals use 15 digits starting with `367090`. Orders outside the requested instrument are out of scope.

## SDKs, symbols and credentials

These Siebly SDKs handle authentication, request signing, typed exchange payloads and broker, referral or channel attribution. They also provide WebSocket reconnect handling for streaming applications. This CLI uses their REST clients for each pass. It adds no telemetry or postinstall scripts.

For each exchange except Hyperliquid, set the uppercased exchange ID followed by `_API_KEY` and `_API_SECRET` in the environment, for example `BYBIT_API_KEY` and `BYBIT_API_SECRET`. Use the credentials for the selected account and product. Extra requirements and example native symbols follow.

| Exchange ID | SDK and source | Spot | Perpetual | Additional live configuration |
| --- | --- | --- | --- | --- |
| `gateio` | [gateio-api](https://www.npmjs.com/package/gateio-api) · [GitHub](https://github.com/sieblyio/gateio-api) | BTC_USDT | BTC_USDT | USDT settlement for perpetuals |
| `kucoin` | [kucoin-api](https://www.npmjs.com/package/kucoin-api) · [GitHub](https://github.com/sieblyio/kucoin-api) | BTC-USDT | XBTUSDTM | `KUCOIN_PASSPHRASE`, classic accounts |
| `coinbase` | [coinbase-api](https://www.npmjs.com/package/coinbase-api) · [GitHub](https://github.com/sieblyio/coinbase-api) | BTC-USD | BTC-PERP-INTX | Advanced Trade key name and PEM private key |
| `hyperliquid` | [@siebly/hyperliquid-api](https://www.npmjs.com/package/@siebly/hyperliquid-api) · [GitHub](https://github.com/sieblyio/hyperliquid-api) | `@1` | BTC | Only `HYPERLIQUID_PRIVATE_KEY` and `HYPERLIQUID_ACCOUNT_ADDRESS`. Use the master address with an API wallet |
| `kraken` | [@siebly/kraken-api](https://www.npmjs.com/package/@siebly/kraken-api) · [GitHub](https://github.com/sieblyio/kraken-api) | XBTUSD | PF_XBTUSD | Use the spot pair altname |
| `htx` | [@siebly/htx-api](https://www.npmjs.com/package/@siebly/htx-api) · [GitHub](https://github.com/sieblyio/htx-api) | btcusdt | BTC-USDT | `HTX_ACCOUNT_ID` for spot. Isolated opening orders for swaps |
| `binance` | [binance](https://www.npmjs.com/package/binance) · [GitHub](https://github.com/sieblyio/binance) | BTCUSDT | BTCUSDT | USDⓈ-M futures |
| `bybit` | [bybit-api](https://www.npmjs.com/package/bybit-api) · [GitHub](https://github.com/sieblyio/bybit-api) | BTCUSDT | BTCUSDT | V5 linear perpetuals |
| `okx` | [okx-api](https://www.npmjs.com/package/okx-api) · [GitHub](https://github.com/sieblyio/okx-api) | BTC-USDT | BTC-USDT-SWAP | `OKX_PASSPHRASE`, cash spot and cross swaps |
| `bitget` | [bitget-api](https://www.npmjs.com/package/bitget-api) · [GitHub](https://github.com/sieblyio/bitget-api) | BTCUSDT | BTCUSDT | `BITGET_PASSPHRASE`, crossed USDT futures |

Confirm native symbols, account modes and availability on the venue. Use base units for spot and native order sizes for linear perpetuals. Gate.io, KuCoin, HTX and OKX perpetual sizes are contracts. The adapters use venue defaults unless specified above, with 1× leverage on KuCoin and HTX perpetual requests. There is no position management or reduce-only mode.

## ESM library

```js
import { readFile } from "node:fs/promises"
import { parseSpec, plan, sync, prune } from "declarative-order-sync"

const read = path => readFile(path, "utf8")
const spec = parseSpec(await read("examples/ladder.yaml"))
const markets = JSON.parse(await read("examples/markets.json"))
const openOrders = JSON.parse(await read("examples/open.json"))
console.log(await plan(spec, { markets, openOrders }))
console.log(await sync(spec, { markets, openOrders }))
console.log(await prune({ exchange: "bybit", market: "spot", symbol: "BTCUSDT" }, { openOrders }))
```

`plan` always previews. Only `sync` and `prune` accept `{ live: true }`, with the same environment and fixture checks as the CLI. Use `fetchMarket(instrument)` for public data, `generateLadder(target, data)` for rounded orders and `diff(target, data, openOrders)` for a pure single-target comparison. Use `plan` for risk checks across targets.

## Development

```sh
npm ci
npm run typecheck
npm run lint
npm test
npm run build
npm run verify:package
```

Offline tests intercept SDK requests, including signed placement and cancellation for both markets. Package verification requires npm and tar. It packs the distribution, checks its contents, installs it in a temporary directory and runs CLI and ESM smoke tests.

`npm run test:live` exits nonzero unless explicitly enabled with `RUN_LIVE_TESTS=1`. The enabled check contacts all ten exchanges for public market data and builds a dry-run plan without credentials or orders.

[MIT license](LICENSE)
