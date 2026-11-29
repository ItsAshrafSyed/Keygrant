# V1 validation progress

Current status and evidence are in docs/verification.md. CI completion below is
operator-reported; its remote artifacts were not independently retrieved here.

- [x] Implement Phases 1–3 and inspect the enforcement paths.
- [x] Install official SDK, commit the genuine lockfile and include the upstream MIT notice.
- [x] Independently review security and fix reproduced issues with regressions.
- [x] Pass local unit/dashboard checks, full types, lint, formatting, builds and CLI packaging.
- [x] Pass local official-SDK stdio protocol and write-authorization checks.
- [x] Receive operator confirmation of passing CI, including runtime, browser and CLI/MCP journey.
- [x] Receive operator confirmation of deployment, an authorized live read and an out-of-scope rejection.
- [x] Confirm initial live usage accounting from the operator's dashboard screenshot.
- [x] Document measured SQLite operations and modeled Cloudflare costs.
- [ ] Complete remaining live rate, budget, shared-quota and lifecycle checks.
- [ ] Complete CLI and MCP management checks against staging.
- [ ] Retain clean-checkout reproducibility results.
- [ ] Retain the full mocked 10–500 RPS matrix and quota correctness results.
- [ ] Compare observable provider credits and Cloudflare consumption with estimates.

No runtime changes, cloud provisioning, npm publication or new live requests are
part of this documentation cleanup. Validation will proceed one item at a time.
