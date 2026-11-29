# Request-path review

Measured on 2026-11-29 using real Node SQLite and the actual store implementation.
Reproduce with `node scripts/inspect-accounting.mjs --before` and
`node scripts/inspect-accounting.mjs`. Saved pre-change sources live in
`.audit/request-path-before/`. These are operation counts, not workerd benchmarks.

## Before

The Worker parsed the batch, called the singleton coordinator to authorize and
reserve, fetched Helius once, then called the coordinator to settle. This remains
the outer flow. D1 was already outside the synchronous path, but snapshot duplication
and a D1-backlog admission gate coupled analytics delivery to availability.

For a warm, healthy, fixed-price single getBalance after old rate entries expire:

| Admission operation             | Statements | Logical rows changed | Purpose                                        |
| ------------------------------- | ---------: | -------------------: | ---------------------------------------------- |
| Outbox COUNT                    |          1 |                    0 | Reject when projection backlog exceeded 10,000 |
| Credential and settings SELECTs |          2 |                    0 | Read current policy                            |
| Four budget SELECTs             |          4 |                    0 | Global/key daily/monthly balances              |
| Expired rate DELETE             |          1 |                    3 | Remove old global/key/RPC-category events      |
| Rate SUMs                       |          3 |                    0 | Count rolling-window requests                  |
| Rate INSERTs                    |          3 |                    3 | Persist rolling-window events                  |
| Budget UPSERTs                  |          4 |                    4 | Debit four counters                            |
| Reservation INSERT              |          1 |                    1 | Durable settlement identity                    |
| Credential UPDATE               |          1 |                    1 | Last-used timestamp                            |
| Credential outbox UPSERT        |          1 |                    1 | Duplicate full credential snapshot             |
| Usage UPSERT and SELECT         |          2 |                    1 | Aggregate and reread metrics                   |
| Usage outbox UPSERT             |          1 |                    1 | Duplicate full usage snapshot                  |
| **Admission total**             |     **24** |               **15** |                                                |

Settlement selected the reservation, updated usage, reread usage, rewrote its full
outbox snapshot, and deleted the reservation: **5 statements, 3 logical writes**.
Total: **29 statements, 18 logical writes**, two synchronous transactions, two DO
RPC calls, one upstream fetch, zero synchronous D1 operations. Driver transaction
begin/commit calls and initialization/alarms are outside these statement counts.

## After

Global and per-key quota state each occupy one durable row. Both contain daily and
monthly balances plus exact rolling-window entries. Admission loads both rows,
validates all limits, and persists them together with the reservation in one
synchronous transaction. It never uses an in-memory credit balance.

| Warm operation                           | Statements | Logical rows changed |
| ---------------------------------------- | ---------: | -------------------: |
| Read global and key quota rows           |          2 |                    0 |
| Multi-row quota UPSERT                   |          1 |                    2 |
| Reservation INSERT                       |          1 |                    1 |
| Credential dirty marker INSERT OR IGNORE |          1 |                    0 |
| Usage aggregate UPSERT                   |          1 |                    1 |
| Usage dirty marker INSERT OR IGNORE      |          1 |                    0 |
| **Admission total**                      |      **7** |                **4** |
| Reservation SELECT                       |          1 |                    0 |
| Usage aggregate UPSERT                   |          1 |                    1 |
| Usage dirty marker INSERT OR IGNORE      |          1 |                    0 |
| Reservation DELETE                       |          1 |                    1 |
| **Settlement total**                     |      **4** |                **2** |
| **Total**                                |     **11** |                **6** |

The first request after export creates two dirty markers, giving eight logical
writes. A cold/migration sample used 21 statements and seven logical writes.
Refunds add quota reads/writes. Repeated methods in a batch share aggregate writes
but retain per-call counts and charges. SQL operation count is not billing: the
[index-aware cost model](costs.md) distinguishes index mutations and exports.

## Decisions and guarantees

Policy/settings caches exist only in the authoritative coordinator, not in edge
Workers. Lifecycle operations invalidate them synchronously; transaction failure
clears them. Cache results are cloned, and status/expiration are checked on each
use. No cross-isolate invalidation protocol or stale authorization window is added.

D1 remains a projection. Export reads current aggregates from stable dirty markers,
then acknowledges only the captured generation and payload. Changes during export
remain pending; stale markers move behind waiting records so hot keys cannot starve
audits. D1 failure leaves durable markers and does not deny an otherwise valid quota
reservation. Local maintenance runs before network export. Local SQL failure still
rolls back admission and fails closed before upstream I/O.

Usage and last-used snapshots are coalesced until export. Local analytics still
require durable aggregate writes; fully memory-buffered analytics were rejected
because crashes would lose counts. Analytics do not authorize or refund requests.
The reservation remains charged on crashes, timeout, malformed upstream response,
or uncertain billing. Settlement is idempotent; documented variable-price refunds
apply only to the original periods.

A two-object key/global design cannot atomically enforce both budgets without a
new distributed reservation protocol. In-memory quota checkpointing can overspend
after restart. Both were rejected. Two transactions remain necessary around external
upstream I/O; never hold a transaction open across that fetch or retry submissions.

Existing counter/rate tables are immutable migration inputs. Each scope hydrates
once, preserving legacy balances, windows and pending reservations. Maintenance
keeps those inputs, prunes new quota history only after stale reservations retire,
and retains unexported analytics. **Do not roll back to the old Worker after migration**:
the old code cannot read new quota rows and would enforce stale balances.

## Limits and pending evidence

One coordinator serializes admissions. Quota JSON rewrites trade row count for bytes
and parsing: 1,000 same-timestamp read calls measured 54,322 combined global/key
JSON bytes; an independent send-category probe measured 72,291 bytes. These are
size measurements, not throughput results. Runtime CPU, contention, p50/p95/p99,
restart/alarm behavior and actual billable cursor rows remain unmeasured here.
The benchmark cannot start because localhost listeners return EPERM.

The [independent review](../.audit/request-path-review.md) and
[local verification instructions](local-verification.md) describe remaining checks.
