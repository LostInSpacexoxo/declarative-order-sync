# Declarative order sync v0.1.0

## Goal
Ship an ESM library and CLI to reconcile spot and perpetual limit ladders on the ten requested Siebly SDKs.

## Decisions
- Use SDK clients for public quotes and rules, private reads and writes. Preserve SDK attribution. Disclose Hyperliquid fees before live execution.
- Validate JSON/YAML, normalize native instrument units with decimal arithmetic and match levels one to one. Use venue-compatible ownership markers. Ignore foreign orders.
- Default to previews. Require explicit live intent, credentials, fresh open orders and bounded risk before writes. Cancel stale orders before placing replacements. Fail closed on ambiguous data.

## Acceptance criteria
Plan, sync, prune, exchanges and offline help work from the installed package. Plans show keep, replace, cancel, place and ignore decisions. Enforce per-order and aggregate USD limits and per-instrument counts. Document formats, exchange constraints and safety limits.

## Test plan
Test rounding, tolerances, ownership, limits, CLI and signed SDK requests offline. Gate public network tests for all ten venues behind RUN_LIVE_TESTS. Run strict typecheck, lint, build and packed installation smoke checks. Do not contact production during development.

## Implementation decisions
- Add `--markets` for fully offline previews. Live mode rejects all fixtures. The ESM entry points use explicit `live: true`.
- Cap an order at $1,000, the combined ladder at $5,000 and final open orders at 20 per instrument. Configured limits can only lower those ceilings. Treat USD, USDT and USDC at parity and restrict perpetuals to linear products.
- Use matching across overlapping tolerance windows. Replace by cancel and place, verify cancellations first and use native batches for OKX and Hyperliquid plus Coinbase cancels. Serialize other writes.
- Exercise signed placement and cancellation for both spot and perpetuals on all ten SDKs and check market normalization with intercepted responses.
