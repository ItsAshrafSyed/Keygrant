# Estimated Cloudflare operating costs

Official pricing reviewed on 2026-11-29. Costs below are estimates, not observed
billing. Helius subscription and overages are separate. This assumes no other
workloads consume the account's allowances.

## Units and pricing

SQL statements are not billing units. A statement can touch many rows or none.
Node SQLite changes count logical table mutations, not Cloudflare billable rows.
Indexes incur extra writes when indexed values change; ordinary quota/usage updates
do not change their indexed keys. Inserts/deletes also mutate key indexes. Measure
DO cursor `rowsRead`/`rowsWritten` and D1 metadata to validate these inferences.

[Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/)
lists a $5 minimum, 10M requests and 30M CPU milliseconds included; overages are
$0.30/M requests and $0.02/M CPU milliseconds. Worker wall-clock duration is not
charged. A Helius fetch is a subrequest, not a second billed Worker invocation.

[Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)
lists 1M requests and 400,000 GB-seconds included; overages are $0.15/M requests and
$12.50/M GB-seconds, rounded up to the billable unit. Each stub RPC call and alarm
is a request. SQLite includes 50M written and 25B read rows monthly, then $1/M writes
and $0.001/M reads. Storage includes 5GB, then $0.20/GB-month. Setting an alarm writes
a row. Legacy DO key-value 4KB operation prices do not apply to this SQL ledger.

[D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/)
separately includes 50M writes and 25B reads monthly, then $1/M writes and $0.001/M
reads. Storage includes 5GB, then $0.75/GB-month. D1 has no hourly compute charge.

## Before and after

[The complete trace](request-path.md) measures a warm healthy single read at
29 statements/18 logical writes before, **11 statements/6 logical writes after**.
The inferred steady billable-row model is **26 before / 8 after**, not a blanket
multiplication of all writes by two. Reservation insert/delete account for extra
key-index writes. Export marker lifecycle and alarms are added separately.

Reproduce the arithmetic with `node scripts/estimate-costs.mjs`. Assumptions:

- 30 days, healthy single-call requests; 10 keys each using one method every minute.
- 20 dirty markers/minute, 864,000 D1 upserts/month and 43,200 alarms. D1 writes,
  read traffic and retained storage remain within included allocations.
- Before: 26 steady DO row writes/request plus two acknowledgement table/index
  writes/export. After: eight steady writes/request plus four marker insert/delete
  table/index writes/export. Add 43,200 alarm writes to each. Stale-marker rotations,
  failures, catch-up exports, one-time migrations, admin traffic and abuse are excluded.
- Assumed Worker CPU range 1–10ms/request for both designs and the original proxy.
  CPU is unmeasured. Identical brackets make the comparison transparent, not an
  assertion that they have identical CPU use.
- One 128MB coordinator continuously active for 30 days is at most 331,776 GB-seconds,
  below the standalone duration allowance. This is arithmetic, not a duration metric.

| Monthly RPC requests | Original lightweight proxy |        Scope before |         Scope after |
| -------------------- | -------------------------: | ------------------: | ------------------: |
| 1M                   |                      $5.00 |               $5.30 |           **$5.30** |
| 10M                  |                $5.00–$6.40 |     $219.77–$221.17 |   **$41.50–$42.90** |
| 100M                 |              $33.40–$51.40 | $2,615.17–$2,633.17 | **$816.90–$834.90** |

The [official Helius proxy](https://github.com/helius-labs/helius-rpc-proxy)
forwards HTTP using a configured secret and fixed upstream, with no durable quota
ledger, D1 or per-key budgets. Its zero-SQL path has much lower infrastructure cost.
These examples use Workers Paid for comparability; a smoothly distributed 1M/month
lightweight proxy workload may fit Workers Free. RPC Scope's free SQL-write allowance
can be exhausted near 12,500 healthy calls/day at eight inferred rows/call, before
markers/alarms and other traffic. Paid Helius access does not imply free gateway hosting.

The prior 18–36 billed-row range blindly doubled logical changes and overstated
some UPDATE costs. This replaces it with explicit index-mutation assumptions.
At high volume, durable writes still dominate. At 100M/month the average load is
about 39 RPC/s, but burst capacity and single-coordinator contention are unproven.
No measured speedup, latency, throughput or production capacity claim is made.

Run `pnpm benchmark:local --count 500` in an environment with localhost sockets,
then collect cursor row metrics and account-wide billing on a separately authorized
staging deployment. See [verification commands](local-verification.md).
