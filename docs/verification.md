# Verification status

Updated 2026-11-30. Initial live checks used the operator's pre-rename deployment.
Fresh Keygrant resource configurations are prepared but have not been deployed
by this rename. Re-run live checks against the new resources after deployment.
npm packages have not been published.

## Confirmed evidence

| Check                                        | Evidence                                                                                                                                                                        |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit and security regressions                | 69 ordinary tests passed locally.                                                                                                                                               |
| Dashboard component and API checks           | Four tests passed locally.                                                                                                                                                      |
| Full TypeScript, lint, formatting and builds | Passed locally.                                                                                                                                                                 |
| CLI packaging and initialization             | Extracted npm tarball initialization passed locally.                                                                                                                            |
| Official MCP SDK                             | Local stdio protocol and write-authorization checks passed.                                                                                                                     |
| CI                                           | Operator reported the workflow passing, including runtime, browser, CLI/MCP journey and benchmark smoke checks. The remote run was not independently retrieved in this session. |
| License and dependency inputs                | Upstream MIT notice and genuine pnpm lockfile are committed. `node scripts/check-release.mjs` passes locally.                                                                   |
| Live staging authentication and forwarding   | Operator reported HTTP 200 and a healthy getHealth result.                                                                                                                      |
| Live method permissions                      | The same scoped credential received HTTP 403 for an out-of-scope method.                                                                                                        |
| Live usage accounting                        | Dashboard screenshot showed one completed getHealth call, one estimated credit and nine remaining credits.                                                                      |

CI exercises mocked Helius infrastructure. The live checks above used the operator's
own deployment and were run from the operator's terminal. These evidence sources
are separate; no credentials or operator deployment URLs are recorded here.

## Remaining validation, one check at a time

- [ ] Verify the staging key's rate limit and corresponding rejection analytics.
- [ ] Verify daily and monthly budgets independently on staging.
- [ ] Verify a shared global budget across two credentials with concurrent requests.
- [ ] Verify expiration, rotation and revocation on staging.
- [ ] Verify CLI management against staging and cross-check the dashboard.
- [ ] Verify MCP management against staging, including human authorization and protected credential delivery.
- [ ] Run `pnpm verify:clean` and retain its clean-checkout results.
- [ ] Run the mocked 10, 50, 100, 250 and 500 RPS matrix and retain latency, throughput, error and quota results.
- [ ] Compare a few authorized direct Helius and gateway requests, observable Helius credits and Cloudflare consumption.

High-throughput tests use mocked upstream calls. Additional live calls and remote
resource changes require operator authorization. A green CI smoke benchmark does
not establish sustained production capacity. No production capacity claim is made.

See [the validation report](release-readiness.md), [local verification commands](local-verification.md),
[staging steps](staging-validation.md), [benchmark method](benchmark-method.md), and
[cost estimates](costs.md). Earlier environment failures and fixes remain in
[the historical decision trail](../.audit/decisions.tsv).
