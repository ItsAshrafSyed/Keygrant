# V1 validation report

Updated 2026-11-30. Current status: staging validation in progress. CI has been
reported passing, and initial live checks confirm authentication, forwarding,
method rejection and estimated usage accounting. Further validation can proceed
one item at a time using [the current checklist](verification.md).

## Completed implementation and checks

- The gateway supports scoped credentials, default-deny methods, atomic global and
  per-key limits, credential lifecycle management and conservative credit estimates.
- The dashboard, CLI and official-SDK MCP server use the same management API.
- Independent reviews checked security fixes, quota persistence, cache invalidation,
  migration and export races. Regression tests cover the reproduced defects.
- The Worker uses its pinned runtime's compatibility date. Its upstream fetch uses
  manual redirect handling and rejects redirect responses without following them.
- Browser regressions cover explicit select and textarea labels, credential creation,
  rotation, revocation, usage views and responsive layouts.
- Local checks passed 69 ordinary tests, four dashboard tests, full TypeScript,
  lint, formatting, builds, extracted CLI package initialization and official MCP
  SDK stdio/write-authorization integration.
- The operator reported a green CI workflow. It runs frozen dependency installation,
  runtime, browser, CLI/MCP journey, mocked benchmark smoke and release-input checks.
  No remote run artifact or exact head revision was independently retrieved here.
- The upstream MIT license and genuine dependency lockfile are committed. The
  release-input check passes. License attribution is in THIRD_PARTY_NOTICES.md.

## Live staging evidence

The operator deployed the project before the Keygrant rename to their own
Cloudflare account. A scoped key
returned HTTP 200 and a healthy getHealth result. An out-of-scope read method
returned HTTP 403 using the same credential. A dashboard screenshot recorded one
completed call, one estimated credit and nine remaining credits.

The new Keygrant resource names have not been provisioned by this rename. Repeat
these checks after deploying the new instance.

These are operator-reported results and screenshot evidence. This session could
not independently reach the deployment because of local network restrictions.
The operator's tests did not submit a transaction. No npm publication was performed.

## Validation to complete

Track remaining live lifecycle, rate/budget, global concurrency, CLI and MCP checks
in [verification.md](verification.md). The clean-checkout command and full mocked
10–500 RPS matrix also need retained results. The CI smoke benchmark covers a
smaller workload and does not replace the requested rate matrix.

Run each check, record its configuration and outcome, then mark that item complete.
Do not infer a pass for an untested behavior from an unrelated successful request.
Live tests use dedicated credentials and small caps. High-throughput load tests
use mocks. Resource changes and additional live tests need operator authorization.
The [staging guide](staging-validation.md) describes the secure procedure.

## Performance and cost evidence

The Node SQLite probe measured a warm fixed-price read at 11 SQL statements and
six logical row writes, previously 29 and 18. This is a database-operation count,
not a latency benchmark or a Cloudflare billed-row measurement. Both versions use
two coordinator calls, one upstream fetch and no synchronous D1 call.

[The cost model](costs.md) separates Worker requests/CPU, Durable Object requests,
SQL rows, duration and D1 projection work. Its CPU and index-write assumptions are
estimates. Actual operating costs and sustained single-coordinator capacity still
need measurements. See [the full request trace](request-path.md) and
[benchmark procedure](benchmark-method.md).

## Supported V1 limits

One coordinator serializes admissions. Mainnet and devnet share budgets. Billing
cycle days are 1–28 UTC. The gateway retains at most 500 credential records and
90 days of local usage/audits. Dashboard breakdowns show up to 2,000 rows and
recent audits up to 200. D1 projections can lag. Direct Helius traffic bypasses
gateway enforcement. Uncertain upstream outcomes retain the reserved estimate.
Unknown methods and unsupported transports fail closed. Old Worker versions
cannot safely read the migrated quota ledger, so rollback across that boundary
is unsupported.

CLI/MCP secret-file checks use POSIX ownership and permissions. Windows ACL-based
secret storage has not been implemented or validated. These limits remain part
of the documented V1 behavior; this documentation update changes no runtime code.
