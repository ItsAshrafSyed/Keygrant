# V1 release-readiness report

Verdict: **NOT RELEASE-READY**. Local remediation and independent source review
advanced, but network/package, actual runtime, browser, and reproducibility checks
are still blocking. Nothing was deployed, published, or tested with real credentials.

## Completed work and evidence

- Independent review in [.audit/security-review.md](../.audit/security-review.md)
  covers all requested threat areas and current official Helius credit/rate references.
  The reviewer did not write the implementation or fixes.
- All three reproduced findings were fixed and independently rechecked. A singleton
  JSON-RPC array can no longer forward methods that Helius forbids in batches.
  Response scanning catches fully/repeatedly percent-encoded keys as well as JSON
  Unicode escapes, with bounded normalization work. Category limits skip zero-call
  categories, so lowering one cap cannot block unrelated methods.
- D1 automatic initialization now executes the checked-in migration, including its
  kind constraint, index, and views. The migration ran twice against real SQLite
  without error. The production Worker and CLI template bundle SQL as text.
- 65 ordinary gateway/core/client/security tests pass. Four dashboard component/API
  tests pass. Gateway/core/test and dashboard scoped type checks pass. Lint and
  formatting pass. Dashboard, CLI, and MCP bundle builds pass; MCP leaves the
  official SDK external. This does not prove protocol compatibility.
- An actual npm tarball was packed locally, extracted into a temporary directory,
  and used for fresh CLI initialization. It includes the Worker, dashboard, root
  Wrangler config, SQL migration, and available notices. Protected local state
  remains owner-only and self-ignored. This is packaging verification, not a clean
  dependency installation or public package release.
- Wrangler deploy **dry-run** succeeds with the SQLite DO, D1, static asset binding,
  current compatibility date, and SQL text rule. There was no real deployment.
- CI now includes the actual runtime, official-SDK CLI/MCP journey, Chromium browser
  checks, and mocked-upstream benchmark. It has not run on a remote CI host here.
  It is not green until its installation and release gates succeed.

## Tests attempted but blocked

| Check                                                   | Observed outcome                                                                                                                                     |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Normal pnpm installation                                | Registry metadata/tarball DNS lookups failed. Installation failed.                                                                                   |
| Offline installation and lockfile-only resolution       | Required metadata/packages were absent from the local mirror; no lockfile was produced.                                                              |
| Full root TypeScript check                              | Four missing-module errors: two official MCP SDK imports, Playwright config, and browser spec. No fabricated declarations or suppression were added. |
| Official SDK stdio protocol and CLI/MCP runtime journey | ERR_MODULE_NOT_FOUND for @modelcontextprotocol/sdk. Tool execution is not verified.                                                                  |
| Actual Cloudflare runtime suite                         | Setup failed with localhost EPERM; all 11 cases remained unexecuted.                                                                                 |
| Browser runtime and Chromium                            | Server startup failed with localhost EPERM; Playwright and Chromium are absent. No screenshots or browser pass claimed.                              |
| Mocked-upstream benchmark                               | JSON report status blocked, with empty run/summary/quota-result arrays. No latency or throughput values exist.                                       |
| Clean committed checkout install/build                  | Guard failed on absent pnpm-lock.yaml. Git was subsequently initialized locally; clean dependency validation is still blocked.                       |
| Exact upstream license                                  | Official raw/API/HTML retrieval did not yield the license text. Exact notice remains absent, and release/pack gates reject it.                       |
| Lockfile commit                                         | Cannot commit an absent or fabricated lockfile. No commit was made.                                                                                  |

The remaining execution requires an environment with npm/GitHub access, working
localhost listeners, and Chromium. This is an infrastructure limitation, not an
approval to omit the checks. Re-run the prepared checks before release.

## Performance and infrastructure costs

The local benchmark now compares the actual local Worker/SQLite DO against an
identical mocked-upstream baseline, alternates five runs at concurrency 1/10/50,
and checks successful IDs/results, exact upstream call counts, and concurrent
per-key/global budgets. It reports p50/p95/p99 and throughput only after those
assertions pass. Its runtime could not start here, so these metrics are **unmeasured**.
See [benchmark method](benchmark-method.md).

The actual ledger operation-count probe measures **11 statements and 6 logical
row writes** on a warm healthy fixed-price read, down from **29 and 18**. Both
versions use two coordinator RPC calls, one upstream fetch, and zero synchronous
D1 calls. First-after-export and cold paths differ. See [the full SQL trace and
correctness guarantees](request-path.md) and [independent review](../.audit/request-path-review.md).

The inferred index-aware cost model gives approximately **$5.30 at 1M**,
**$41.50–$42.90 at 10M**, and **$816.90–$834.90 at 100M** healthy monthly requests.
The original lightweight proxy is approximately $5, $5–$6.40 and $33.40–$51.40
respectively under identical assumed 1–10ms Worker CPU brackets. These are
[estimates with explicit exclusions](costs.md), not runtime billing measurements.
Durable writes remain the main cost at scale; capacity remains unproven.

The optimization adds restart, migration, rollback, cache invalidation, idempotent
refund and export-race coverage. Review found and fixed starvation of later audit
exports behind continuously changing hot usage markers. The new regression uses
50 keys and 100 hot markers. D1 export outages no longer block quota admission.
Local analytics remain durable; no in-memory quota checkpoint shortcut was taken.
Old Worker rollback across the new quota storage boundary is unsupported.

[Exact commands and required environment permissions](local-verification.md) are
provided for every blocked check. SDK/Chromium installation, exact upstream notice and a successful clean committed
checkout remain release blockers. A genuine lockfile has now been added and pnpm
confirmed it matches the manifests; offline installation still lacks p-limit.

## Real Helius integration steps

Only perform these after explicit operator authorization and successful mocked checks:

1. Install dependencies with network access, generate and commit a real lockfile,
   retrieve and retain the exact upstream license, and pass the clean-checkout checks.
2. Select a non-production Cloudflare account/project or separate staging Worker,
   namespace, and D1 database. Review the intended account, Worker name, and costs.
3. Generate a random administrator token locally. Supply it and the operator's own
   Helius key through Worker Secrets using secure Wrangler prompts/stdin. Never paste
   either into chat, logs, shell arguments, or the repository.
4. Configure low global/per-key caps and a read-only expiring test credential. Match
   provider RPC/DAS/send/program caps and UTC billing day to the actual subscription.
5. Send a few authorized getHealth/getBalance requests on mainnet/devnet. Check IDs,
   denial of an unauthorized method, usage increments, rotation, expiry, and revocation.
   Do not send a real transaction merely to test the gateway.
6. Verify upstream rotation preserves scoped key identities. Direct Cloudflare secret
   changes need Cloudflare audit evidence or an operator-reported upstream audit event.
7. Compare RPC Scope estimates against Helius's authoritative dashboard, then revoke
   test sub-keys. Review Cloudflare request logging and account-wide usage/cost metrics.

## Remaining V1 limits

One coordinator serializes all admissions; production capacity is unproven. Mainnet
and devnet share budgets. Billing days are 1–28 UTC. The gateway retains at most
500 credential records and 90 days of DO aggregates; dashboard breakdowns show up
to 2,000 rows and recent audits up to 200. D1 projections lag, and direct Helius
traffic cannot be controlled. Unknown/unsupported methods and transports fail closed.
Uncertain upstream outcomes retain reservations. No new V1 features were added.

CLI/MCP file permission checks target POSIX owner-only filesystem permissions.
Windows ACL-based secret storage has not been implemented or validated.

## Compatibility and lockfile correction

Worker/staging dates now match the pinned workerd release, 2026-05-26. The runtime
harness reads the root config, and a failing-before/passing-after regression checks
the date bound. All 65 ordinary tests passed before the later offline installation
attempt. The genuine lockfile matches the manifests; CI now uses frozen installs.
The offline attempt failed on missing p-limit and did not verify installation.
Earlier missing-lockfile observations above are historical; the exact upstream
license remains missing. Runtime execution still fails localhost EPERM here.

## Forwarding correction and latest executable checks

The runtime CI log exposed a production bug: Workers rejects `redirect: error`
before any upstream call. The adapter now uses `manual` and rejects non-success
statuses, preserving fixed hosts, no redirect following and no retries. A unit
regression failed before the fix and passed after, covering five redirect statuses.
A new runtime regression checks rejection, a single upstream attempt and retained
credits. Independent review confirmed the installed workerd binary's rejection
and the security properties of the correction.

Current local results are **66 ordinary tests passed**, full root TypeScript, lint
and formatting passed, and **official SDK stdio/write-authorization tests passed**.
Previous missing-SDK/type errors above are historical. The 12-case runtime suite
still stops at localhost EPERM here; no runtime pass is claimed. Browser, actual
performance, clean installation and exact upstream license remain release blockers.
