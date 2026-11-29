# Request-path optimization

- [x] Trace old request SQL and current official pricing.
- [x] Compare consolidation, policy caches, and analytics buffering designs.
- [x] Persist global and per-key credit/rate state in two rows; migrate legacy state safely.
- [x] Cache policies/settings only within the authoritative DO with synchronous invalidation.
- [x] Coalesce durable analytics export markers and group batch method updates.
- [x] Keep D1 outside request path and independent of hard-quota admission.
- [x] Test restart, migration, refunds, rollback, revocation, and export races.
- [x] Measure before/after SQL work and recalculate billed-row cost assumptions.
- [x] Independently review final implementation.
- [x] Retry install/runtime/browser/MCP/benchmark and document exact unblock commands.
- [x] No production deployment, publication, or real credentials.

Runtime/browser/MCP/performance execution remains blocked, not passed. Exact
unblock commands and permissions are in docs/local-verification.md.
