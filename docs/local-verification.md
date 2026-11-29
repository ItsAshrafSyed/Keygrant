# Completing verification locally

The restricted session cannot resolve npm/GitHub hosts or bind localhost sockets.
`registry.npmjs.org` lookup returns ENOTFOUND; runtime listener preflight returns
EPERM. The local package mirror lacks required metadata. MCP SDK and Playwright
are absent. No permission request can be escalated in this session.

Run these from the repository root in a normal developer terminal. Required access:

- DNS and outbound HTTPS to npm registry, GitHub/raw.githubusercontent.com and
  Playwright's Chromium download endpoints.
- Permission to install packages, run esbuild/workerd/Chromium subprocesses, and
  write a local pnpm cache plus the checkout. No Cloudflare credentials are needed.
- Loopback TCP listen/connect on 127.0.0.1, including ports 8791/8792 and ephemeral
  ports used by Miniflare, inspector and mocked upstream.
- A real Git checkout for clean committed checkout verification.

## Install and preserve source notices

```bash
node --version # >=22.13
pnpm install
pnpm exec playwright install chromium
mkdir -p licenses
curl --fail --location https://raw.githubusercontent.com/helius-labs/helius-rpc-proxy/main/LICENSE --output licenses/helius-rpc-proxy.LICENSE
```

Verify the exact upstream notice against the repository revision used for the
adapter; retain its authors/copyright unchanged. Update THIRD_PARTY_NOTICES.md to
record the verified revision and remove the retrieval-blocked statement. Do not
substitute RPC Scope's MIT notice. `pnpm install` installs the official MCP SDK from
packages/mcp/package.json and generates the genuine dependency lockfile. Do not
hand-author a lockfile or mock SDK types to make checks pass.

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
must have status complete and passing quota assertions before quoting percentiles.
Account billing and geographically distributed latency require a separate,
explicitly authorized staging test; Node SQLite counts are insufficient evidence.

## Reproducible checkout

Review and commit the implementation, genuine pnpm-lock.yaml and exact license in
the intended Git repository. Then run:

```bash
pnpm verify:clean
```

That command clones committed HEAD into a temporary directory and installs with
`--frozen-lockfile`, then executes its checks. An uncommitted working-tree build is
not a substitute. Separately rerun browser/performance checks on that clean tree.
Do not run deploy or publish commands as part of this verification.

For a real Helius test, follow the authorization and low-budget read-only staging
steps in [the release report](release-readiness.md#real-helius-integration-steps).
