# Completing verification locally

Use these commands for independent verification or a clean checkout. The license
and lockfile are committed, full local types and SDK checks pass, and the operator
reported green CI. Some restricted agent sessions still cannot resolve remote
hosts or bind localhost sockets; use a normal terminal for those checks.

Run these from the repository root in a normal developer terminal. Required access:

- DNS and outbound HTTPS to npm registry, GitHub/raw.githubusercontent.com and
  Playwright's Chromium download endpoints.
- Permission to install packages, run esbuild/workerd/Chromium subprocesses, and
  write a local pnpm cache plus the checkout. No Cloudflare credentials are needed.
- Loopback TCP listen/connect on 127.0.0.1, including ports 8791/8792 and ephemeral
  ports used by Miniflare, inspector and mocked upstream.
- A real Git checkout for clean committed checkout verification.

## Install committed dependencies

```bash
node --version # >=22.13
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm test:release
```

Keep the committed lockfile and upstream license. The official MCP SDK is a
runtime dependency of packages/mcp. [CI recovery](ci-recovery.md) explains how to
recover missing files in an incomplete checkout without fabricating them.

## Mocked validation, no paid credentials

```bash
pnpm typecheck
pnpm lint
pnpm format:check
pnpm test
pnpm test:dashboard
pnpm build
pnpm test:cli
pnpm test:mcp
pnpm test:runtime
pnpm test:journey
pnpm test:browser
pnpm benchmark:local --count 500 > artifacts/benchmark-local.json
node scripts/inspect-accounting.mjs --before > artifacts/accounting-before.json
node scripts/inspect-accounting.mjs > artifacts/accounting-after.json
node scripts/estimate-costs.mjs > artifacts/cost-model.json
pnpm test:release
```

The runtime suite exercises a real local Worker/DO and mocked Helius. Browser tests
cover desktop/mobile flows against separate local runtimes. The MCP journey checks
management through the official SDK and local secret delivery. Benchmark reports
must have status `verified-local-runtime` and passing quota assertions before quoting percentiles.
Account billing and geographically distributed latency require a separate,
explicitly authorized staging test; Node SQLite counts are insufficient evidence.

## Reproducible checkout

Run this against the committed implementation, lockfile and license:

```bash
pnpm verify:clean
```

That command clones committed HEAD into a temporary directory and installs with
`--frozen-lockfile`, then executes its checks. An uncommitted working-tree build is
not a substitute. Separately rerun browser/performance checks on that clean tree.
Do not run deploy or publish commands as part of this verification.

For a real Helius test, follow the authorization and low-budget read-only staging
steps in [the staging guide](staging-validation.md#live-test-evidence-to-capture-after-authorization).
