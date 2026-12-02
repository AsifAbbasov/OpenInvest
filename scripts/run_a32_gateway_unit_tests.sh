#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
FRONTEND="$ROOT/frontend-next"
TEMP="$(mktemp -d "${TMPDIR:-/tmp}/openinvest-a32-unit-XXXXXXXX")"
trap 'rm -rf "$TEMP"' EXIT
cd "$FRONTEND"
# In the real repository use the pinned frontend TypeScript compiler (pnpm@11.8.0).
if command -v pnpm >/dev/null 2>&1; then TSC=(pnpm exec tsc); else TSC=(tsc); fi
"${TSC[@]}" --strict --target es2022 --lib es2022,dom,dom.iterable --module commonjs --moduleResolution node --outDir "$TEMP" \
 src/features/demo/serverRoutePolicy.ts src/features/demo/serverDemoConfig.ts src/features/demo/serverGateway.ts
OPENINVEST_A32_TEST_DIST="$TEMP" node --test tests/demo-gateway.unit.test.cjs tests/demo-gateway.http.test.cjs
