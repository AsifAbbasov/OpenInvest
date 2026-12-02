#!/usr/bin/env bash
set -euo pipefail
# Run ONLY in a disposable copy with candidate patch applied. Installs dependencies there.
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
node -e 'const v=process.versions.node.split(".").map(Number);if(v[0]<22||v[0]===22&&(v[1]<22||v[1]===22&&v[2]<2))throw Error("Node >=22.22.2 required")'
if ! command -v pnpm >/dev/null 2>&1; then echo 'PNPM_11_8_0_REQUIRED'; exit 3; fi
if [ "$(pnpm --version)" != "11.8.0" ]; then echo 'PNPM_VERSION_MISMATCH'; exit 3; fi
export NEXT_PUBLIC_OPENINVEST_DEMO_BUILD=1
export OPENINVEST_DEMO_GATE_ENABLED=1
export OPENINVEST_DEMO_EXISTING_INGRESS_RAW_TARGET_VERIFIED=1
export NEXT_PUBLIC_OPENINVEST_API_BASE_URL=""
export OPENINVEST_DEMO_PUBLIC_ORIGIN=https://demo.example.invalid
export OPENINVEST_DEMO_PRIVATE_GO_ORIGIN=http://127.0.0.1:45001
export OPENINVEST_DEMO_SEEDED_EMAIL=demo@openinvest.invalid
export OPENINVEST_DEMO_DATABASE_ID=oi_demo_synthetic_01
export OPENINVEST_DEMO_LISTEN_HOST=127.0.0.1
python3 scripts/demo/validate_route_matrix.py --repo-root .
bash scripts/run_a32_gateway_unit_tests.sh
pnpm --dir frontend-next install --frozen-lockfile
pnpm --dir frontend-next typecheck
pnpm --dir frontend-next build
pnpm --dir frontend-next test
node --test frontend-next/tests/demo-gateway.next-production.test.cjs
