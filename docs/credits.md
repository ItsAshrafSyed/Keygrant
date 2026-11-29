# Credit and rate accounting

The pricing version is `helius-2026-11-29`. Sources are linked in [research](research.md).
The allowlist is explicit. No unknown method receives a generic 1-credit default.

| Method group                                                                                                   |                                                                     Reserved credits |
| -------------------------------------------------------------------------------------------------------------- | -----------------------------------------------------------------------------------: |
| Registered standard RPC, listed archival methods, priority fee estimate, getProgramAccountsV2, sendTransaction |                                                                                    1 |
| getProgramAccounts                                                                                             |                                                                                   10 |
| Registered DAS methods                                                                                         |                                                                                   10 |
| getTransfersByAddress                                                                                          |                                                                                   10 |
| getTransactionsForAddress signatures                                                                           |                                                                                   10 |
| getTransactionsForAddress full or omitted detail mode                                                          | 10 per 100 requested results, rounded up, 10 minimum; unspecified limit reserves 100 |

For getTransactionsForAddress, a valid correlated response reconciles full data
against returned records. Signatures responses cost 10 flat, including the provider's
default signatures mode. Documented JSON-RPC failures refund this method's reservation.
Other failures retain estimates because universal free-error behavior was not established.
Missing, malformed, oversized, or interrupted responses retain reservations.

A synchronous SQLite transaction validates the active credential, permitted methods,
expiration, all global/key credit counters, and all rolling request counters. Only after
it commits can the Worker forward. Calls in a batch count individually. Notification
calls reserve credits and consume rate allowance. Mixed unauthorized batches do no
upstream work. RPC category caps also include sendTransaction and getProgramAccounts;
their special limits are additional caps. DAS has its own provider category.

Budgets reset by UTC day and by a configurable UTC monthly billing day 1–28. This
range avoids ambiguous dates in shorter months. Mainnet and devnet share budgets.
Changing a budget does not erase usage. Changing billingDay selects a different cycle;
do it at the intended rollover, since an administrator can intentionally select a cycle
with different recorded usage. Raising caps does not create Helius subscription capacity.

Reservations remember the original periods. Settlement is idempotent. Rotation preserves
key identity and usage. Revocation does not cancel already admitted transactions. Pending
reservations older than 24 hours become failed attempts with their estimates retained.

The API's budget counters cover their exact current periods. Usage totals cover 90 days
of retained DO aggregates. The latest 2,000 aggregate rows appear in breakdowns, and
latest 200 audit entries appear in the dashboard. D1 retains projected records for operator
queries; it can lag by a minute or longer during an outage. Export backlog does not
block durable quota enforcement. D1 analytics are never an authorization source.

Latency totals are per-call shares of batch wall time; averages are estimates. Gateway
latency includes upstream time, policy admission, and response read, but excludes the
final settlement RPC and edge-to-client transit. It is not Worker CPU time.

V1 retains at most 500 credential records, including revoked keys. Use a separate
deployment or extend storage/pagination before exceeding that limit.
