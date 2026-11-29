# RPC Scope request-path optimization review

Historical source review from 2026-11-29. See [current verification status](../docs/verification.md) for later CI and staging results.

Independent read-only review of the optimization against `.audit/request-path-before/store.ts.txt`
and `.audit/request-path-before/coordinator.ts.txt`. The reviewer did not author the
implementation. Source, quota, cache, projection, and migration paths were read;
only this report was written. No real credentials, upstream requests, or deployment
were used.

## Verdict

No remaining concrete correctness issue was found in the reviewed optimization.
Hard enforcement, cache rollback, migration, retention and export-fairness checks
pass. The review reproduced one projection starvation issue; the implementation
now fixes it and the independent reproduction no longer starves the later audit.
This is a source/SQLite review verdict, not Cloudflare runtime or release approval.

Local maintenance now runs before D1 awaits. Stale reservations are retired in
bounded batches, and period pruning stops until no stale pending reservation remains.
The 120-day pruning horizon is longer than the 24-hour pending window and possible
UTC billing-month age. Immutable legacy inputs remain available for lazy hydration.
Pending analytics are protected against local retention deletion.

### Fixed P2: stale hot markers could starve later export records

`projectionSnapshots()` always selects `ORDER BY rowid LIMIT 100`. Correct generation
checks skip acknowledgement when a new request changes a snapshot during D1 I/O,
but leave that marker at the same old rowid. If the first 100 markers remain hot,
a later marker is never selected. The backlog remains over 100, so the alarm keeps
retrying those same markers after one second.

A real SQLite probe drained initial administrative exports, admitted calls for 50
keys to create 100 credential/usage markers, and appended one later audit marker.
For five cycles it captured a snapshot, admitted/settled another call for every key,
and acknowledged the old snapshot. All five cycles selected the same 100 hot markers,
never selected the audit, and left a backlog of 101. This behavior was possible in
the earlier snapshot design too; the current fairness/cost requirement makes it relevant.

The fix moves an existing stale marker to the rowid tail without changing its ID
or data. A generation mismatch defers the marker; a generation match still requires
an exact-payload DELETE RETURNING before acknowledgement succeeds. A newer
administrative payload therefore remains pending and also receives fair ordering.
These writes happen during export acknowledgement, not RPC admission/settlement.

The new 50-key regression passes. Re-running the independent five-round probe
selected the later audit in round 1 (zero-based), exported it, and left 100 changing
hot markers rather than the original 101-marker permanent backlog. Stable audit
records now make progress while hot aggregate generations keep changing.

## Executed checks

- `node node_modules/vitest/vitest.mjs run tests/optimization.test.ts` passed **12/12**.
- `node node_modules/vitest/vitest.mjs run` passed **64/64** ordinary tests at 23:07:38
  local time on 2026-11-29.
- A direct Node SQLite upgrade probe compiled both the saved original store and
  current store. It created an original 11-column usage table, reserved 100 credits
  through the old code, then instantiated the new code on the same database. The
  new generation column appeared, another 1-credit call was admitted, and the old
  reservation reconciled to 10 credits. Both global and key daily usage ended at
  **11**, with the original outbox snapshots still exportable.
- A direct synthetic state-size probe admitted 1,000 sendTransaction method calls
  into the actual ledger at one timestamp. No transaction or upstream request was
  sent. The global quota JSON was **54,139 bytes** with 3,000 rolling entries, and
  the key quota JSON was **18,152 bytes** with 1,000 entries. Attempt 1,001 was rate
  limited. These are size/correctness observations, not latency measurements.

- The current accounting inspector reports **11 SQL statements / 6 logical row
  writes** for a warm successful single-call request: admission 7/4 and settlement
  4/2. Cold start is 21/7; the first request after export is 11/8 because two dirty
  markers must be inserted again. Its 1,000-call getBalance size probe reports
  global/key JSON of **36,155 / 18,167 bytes**. These are local SQL/state counts,
  not Cloudflare latency or billed-row measurements.

## Correctness observations

- Both quota rows are loaded from SQLite and mutated as transaction-local parsed
  objects. A single multi-row UPSERT persists them within the same transaction as
  the reservation and usage updates. No quota state is authoritative only in memory.
- Policy and settings caches return clones. Mutation invalidates the affected cache,
  and any thrown transaction clears both caches. The regression suite exercises a
  later SQL failure after quota updates, administrative rollback, policy changes,
  key rotation/revocation, and expiration checks on warm cache hits.
- Negative and unsafe credit balances are rejected. Distinct day/month keys remain
  intact. Billing-cycle checks, reservation settlement, and refund idempotence retain
  the same synchronous authority as admission.
- Lazy migration reads each scope's existing counters and rolling rates only when
  its quota row does not yet exist. Later admissions read the new row, preventing
  re-import/double counting. A key not yet migrated can still import its own legacy
  balance after the global scope has migrated.
- Existing reservation schema is retained. Original periods survive upgrade, so
  refunds apply to the original global and key periods exactly once.
- Outbox INSERT OR IGNORE coalesces regular usage/last-used markers. Export reads
  current aggregates. Acknowledgement checks captured generation and marker data,
  so a newer usage update, admission, policy update, rotation, or revocation leaves
  work pending rather than deleting the newer state.
- Existing snapshot-shaped outbox values contain the identifiers needed by the new
  export code. The upgrade probe exercised those old values without rewriting or
  losing them.
- Repeated methods in a batch now share one aggregate write per method while their
  individual request, credit, result, and latency contributions remain counted.
- Removing the outbox-count admission gate means D1/export backlog no longer blocks
  otherwise valid enforcement. Local SQLite still must be writable; fail-closed
  behavior remains correct if durable quota/usage/reservation work cannot commit.

## Cost and behavior limits

The six logical writes expected for a warm healthy fixed-price single call are
four admission writes (two quota rows, reservation, usage) and two settlement writes
(usage and reservation deletion). First dirty markers and export acknowledgements
add amortized work; refunds add quota updates. Cold/migration paths have extra reads.
The original saved implementation measured 29 statements / 18 logical writes.
A 26-before / 8-after billed-row model adds reservation/rate index mutations,
but remains an estimate. At export, old markers add two modeled billed rows for
deletion; new coalesced marker insertion plus deletion add four. Deferrals add
off-path row/index mutations when snapshots change during export.

Do not automatically double every logical UPDATE for index billing. Regular quota
and usage updates do not change their indexed keys. Reservation insertion/deletion
and marker lifecycle do mutate key indexes. Actual billed rows require Cloudflare
cursor/account metrics. SQL statements are not a billed-row measurement.

Durable local analytics remain on the request path. This optimization separates
quota authority from analytics and removes synchronous D1/export pressure; it does
not make all analytics best-effort or memory-buffered. That choice preserves the
previous analytics durability guarantee.

The old Worker cannot read the new quota-state rows and legacy counters stop
changing after migration. Operators must not roll back across this schema boundary.

Actual workerd restart/alarm behavior, D1 delivery during failure, throughput,
latency percentiles, browser, and MCP execution remain separately unverified until
the environment permits those checks. No benchmark speedup is claimed here.
