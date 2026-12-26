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
