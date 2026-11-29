# Security model

`ADMIN_TOKEN` is a separate, random administrator bearer credential of at least
32 characters provisioned through Cloudflare Worker Secrets. It is never accepted
in an RPC sub-key query. There is no public first-user setup endpoint. Admin
requests with an Origin must match the deployment origin. No admin CORS is granted.
The dashboard holds the token in memory; refresh logs out.

Sub-keys contain 256 random bits and only SHA-256 hashes are persisted. Raw tokens
are returned once during creation or rotation over the authenticated management API.
CLI/MCP delivery uses owner-only local files. Treat all tokens and generated URLs as
secrets. Revocation and rotation reject new admissions immediately; requests already
admitted may finish. Revoked credentials cannot be reactivated or rotated.

The complete batch is parsed and authorized before any upstream request. Requests
are limited to 1 MiB, responses to 8 MiB, and batches to 100 calls with stricter
historical limits. Unknown transports, arbitrary paths, unknown methods, and unsafe
pricing inputs fail closed. All methods in a permitted batch count toward limits,
including notifications. A rolling 1,000ms window enforces request rates.

Upstream routing is fixed to HTTPS mainnet/devnet Helius hosts, refuses redirects,
forwards fresh headers, and has a 15-second timeout. There is one fetch attempt.
Transaction submission is never retried. Large legitimate responses can be rejected
after Helius has billed them. An HTTP error, timeout, interrupted execution, or
malformed upstream response retains the reserved estimate. Only documented
getTransactionsForAddress response pricing permits a refund.

Credential hashes, policies, limits, and reservations live in one SQLite Durable
Object transaction boundary. D1 projections never decide access. An outbox retries
D1 writes and acknowledges the exact snapshot; overwriting an aggregate while a
flush runs cannot delete its new value. Stale markers move behind waiting records
to prevent export starvation. D1 backlog does not block admissions; durable quota
storage failure or missing secrets rejects work. Policies are cached only within
the authority, invalidated synchronously on changes and checked for expiry each use.

Usage contains internal key IDs, registered method names, UTC days, estimates,
result counts, reason codes, and timing sums. It never contains request parameters,
addresses, transactions, raw credentials, or provider exceptions. Invocation logs
and traces default off because the inbound and upstream URLs contain query keys.
Review Cloudflare request logging, Logpush, WAF logs, browser tooling, and external
monitoring before enabling them. Prefer Authorization headers for RPC clients
that support them. No telemetry is sent to an RPC Scope service.

A key grants only RPC access, never access to its own or another key's management
or usage API. Administrators can access all management data. There is one admin
role in V1. Local CLI/MCP processes have the administrator's privileges. Run MCP
read-only unless the user expressly authorizes a write. Tool annotations are not
permission enforcement.

The operator's Cloudflare account and Helius account are trusted. Someone who can
edit secrets, Worker code, DO storage, or D1 can alter controls. Protect those accounts.
Direct Helius traffic, another gateway deployment, and downstream clients' retries
are outside the gateway's limits. Cloudflare infrastructure abuse costs are not capped
by the estimated Helius credit ledger. Add account-level protections as appropriate.
