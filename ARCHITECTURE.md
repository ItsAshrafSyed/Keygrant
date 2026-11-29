# RPC Scope architecture

## State ownership

The Worker owns HTTP parsing, administrator authentication, static assets, and the single non-retrying upstream fetch. A SQLite Durable Object owns credential hashes, policies, settings, atomic reservations, counters, and an outbox. D1 stores credential, settings, audit, and aggregate usage projections. D1 reads never authorize a request.

Two designs were considered. Separate objects per key distribute load but cannot transact against the deployment's budget without a reservation protocol and failure recovery. One coordinator per deployment gives one transaction for global and credential budgets, rates, and policy checks. V1 chooses one coordinator. This deliberately limits deployment throughput; measure before changing it. Never shard by network because that would duplicate a shared budget.

Admission is synchronous SQLite work with no external await. Rotation, revocation, settings changes, and admission share this ordering. Accepted work can finish after a revoke; no new admission can use the old secret. A pending reservation remains charged after a crash or uncertain timeout. Only documented response-based pricing permits a refund. Refunds refer to the reservation's original day and billing month.

## Contracts

`POST /` and `POST /devnet` accept bounded JSON-RPC 2.0 single or batch requests. Only registered methods and whole authorized batches proceed. No arbitrary upstream path or query is forwarded. The upstream hosts are fixed mainnet/devnet Helius destinations.

`/api/*` requires an administrator bearer token provisioned as `ADMIN_TOKEN` in Worker Secrets. There is no unauthenticated claim-first setup endpoint. Dashboard tokens remain in memory. CLI and MCP store local configuration with restrictive permissions. Creation and rotation return a secret exactly once. MCP saves it in a new owner-readable local file and never returns its contents.

All clients call the management API. Shared Zod contracts validate external inputs. Settings and key updates are complete validated policies; immutable lifecycle fields cannot be patched.

## Deployment

One Worker serves React static assets at `/dashboard/`, an RPC gateway, and the admin API. It binds one SQLite Durable Object namespace and one D1 database. Secrets are configured through Wrangler or Cloudflare, never through D1. No vendor-operated service exists.

## Privacy

Do not log requests, URLs, upstream exceptions, RPC parameters, transaction data, or raw secrets. Invocation logs and traces default off because query-key RPC URLs and upstream URLs can contain credentials. Analytics store registered method names, internal key IDs, counts, estimates, result classes, and durations only. Cloudflare and Helius are infrastructure processors chosen by the operator.

## Request-path storage

The authoritative coordinator caches cloned policies/settings and invalidates them
synchronously on administrative changes and transaction errors. Quota balances and
rolling windows remain durable, loaded from global and per-key rows on every
admission and written together with the reservation. Last-used time shares the key
quota row. Daily usage is durable local aggregation; D1 exports coalesce through
generation-checked dirty markers. No D1 call or backlog gate sits on admission.

Existing counters/rates are imported once per scope. Old Worker versions cannot
read the new ledger, so rollback across this storage change is unsupported. See
[the measured operation trace](docs/request-path.md), migration guarantees and costs.
