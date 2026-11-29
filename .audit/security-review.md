# RPC Scope V1 independent security review

Reviewed on 2026-11-29 by the independent `release_security_review` agent.
This reviewer did not author the implementation or the remediation. The reviewer
inherits the parent's model; this is independent authorship, not model diversity.
Only this report was written. No deployment, external mutation, paid request, or
real credential was used.

## Verdict at review

Two concrete issues were reproduced with local, mocked inputs. They were sent to
the implementing agent for remediation. No additional high-severity authentication,
method-permission, or credit-budget bypass was found in the reviewed source.
Passing local tests does not certify the Cloudflare runtime, D1 alarm delivery,
MCP protocol, clean installation, browser behavior, or live upstream billing.
Those checks remain separate evidence requirements.

## Findings

### P2: a singleton JSON array bypassed provider no-batch restrictions

`packages/core/src/index.ts`, `authorize`, rejects getTransactionsForAddress and
getTransfersByAddress only when `calls.length > 1`. `parseCalls` turns a singleton
JSON-RPC array into a one-item call list. The original batch identity is therefore
lost, allowing a provider-unsupported batch to pass authorization and be forwarded.

A direct in-memory bundle of the actual core code returned:

```json
{ "originalWasBatch": true, "parsedLength": 1, "authorizedCosts": [100] }
```

Input was `[{"jsonrpc":"2.0","id":1,"method":"getTransactionsForAddress","params":["address"]}]`
with an explicitly permitted method and a sufficient budget. This is a transport
compatibility/enforcement defect, not an unauthorized-method or credit-overspend bypass.

The [official rate limits](https://www.helius.dev/docs/billing/rate-limits) say
these two methods do not support batch requests. Reject their original HTTP JSON
array form, including one item, before forwarding. Preserve the known request ID
in the rejection. The parent confirmed this finding and is implementing a gateway
boundary guard and an HTTP regression.

### P2: percent-encoded upstream credential reflection evaded the response check

`apps/gateway/src/upstream.ts`, `forward`, parses JSON and scans its serialized
value for the raw key or `encodeURIComponent(key)`. API keys composed of ordinary
letters, digits, and hyphens are unchanged by `encodeURIComponent`. A JSON error
containing the key as a percent-encoded URL query passes both checks.

A mocked successful HTTP response containing a JSON-RPC error with
`?api-key=%75%70%73%74%72%65%61%6d%2d%73%65%63%72%65%74` for the dummy secret
`upstream-secret` produced:

```json
{ "returned": 200, "decodedErrorContainsSecret": true }
```

This shows encoded secret disclosure through an upstream error. It is not evidence
that real Helius currently returns this particular encoding. The threat is a valid
but unsafe upstream error response. Decode string/URL forms before secret scanning,
or remove upstream-controlled error text and data while preserving the JSON-RPC ID
and code. Keep the no-retry rule and the reservation on an unsafe response.

## Threat checks

| Area                       | Observation and evidence                                                                                                                                                                                                                                                                                                                        |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sub-key generation         | `newSecret` uses 32 CSPRNG bytes and an unambiguous prefix. Full 256-bit random sub-key secrets are not generated with Math.random.                                                                                                                                                                                                             |
| Hashing                    | `hashSecret` uses SHA-256; only hashes enter credentials storage and D1 projection. High-entropy random secrets do not require password stretching. Public management listings exclude hashes and raw secrets.                                                                                                                                  |
| Rotation/revocation        | Hash/policy mutation and admission use one store authority and synchronous transactions. Old hashes cannot authorize a later admission. Revoked keys remain revoked after policy updates. Previously admitted work may finish, as documented.                                                                                                   |
| Expiration                 | `authenticate` rejects expiresAt at or before the admission timestamp. Key identity and usage survive rotation.                                                                                                                                                                                                                                 |
| Admin API                  | Every `/api/*` route is behind the separate Worker Secret bearer token check. Verification uses Web Crypto HMAC verification. Missing/short secrets fail closed. Cross-origin browser admin requests are rejected; no admin CORS permission substitutes for authentication.                                                                     |
| Bootstrap                  | No public claim-first account endpoint exists. CLI creates an independent private admin token and Wrangler provisions it. RPC sub-keys cannot use the management API.                                                                                                                                                                           |
| Browser storage            | Dashboard token and one-time issued credential remain in React memory. No localStorage/sessionStorage or credential cookies were found. React escapes metadata. CSP restricts scripts/connects and framing.                                                                                                                                     |
| Logging                    | No request/payload/raw-credential logging was found in shipped source. Worker invocation logs and traces default off. Platform/WAF/external logging still requires operator review. Wrangler sanitizes logs by default in the inspected installed implementation.                                                                               |
| MCP                        | Public server entry point wraps every write in local opt-in, strict operation validation, and per-operation elicitation. Denied/unsupported elicitation does not call the action. New credentials are written to exclusive owner-only files; tool results return locations, not contents. Protocol execution still needs actual SDK validation. |
| Local files                | CLI rejects symlinks for final secret files, requires owner-only permissions/ownership, uses exclusive creation, and keeps `.rpc-scope` owner-only with an internal ignore-all `.gitignore`.                                                                                                                                                    |
| Method authorization       | Explicit registry plus per-policy allowed methods denies unknown names, prototype property names, aliases, and unauthorized mixed batches before fetch. The singleton provider-batch issue above was the exception found.                                                                                                                       |
| Atomic quotas              | Admission has no await inside its SQLite transaction. Global and per-key day/month counters are all tested before all are incremented. Rate scopes share that transaction. No D1 projection read authorizes a call.                                                                                                                             |
| Periods                    | Distinct `day:` and `month:` keys avoid collisions on billing day 1. A direct actual-store SQLite probe consumed two credits on Jan 31, hit daily budget rejection, then admitted Feb 1 with separate monthly totals of 2 and 1. Billing-day changes select a new configured cycle and are privileged/documented.                               |
| Reconciliation             | Reservations remember original periods. Settlement deletes the reservation atomically, making a second settlement a no-op. Only documented getTransactionsForAddress behavior refunds; transport/parse/unsafe-response outcomes remain charged.                                                                                                 |
| SSRF/upstream manipulation | Only fixed HTTPS Helius mainnet/devnet hosts are constructed. Client query/path/headers are not forwarded. Redirects are errors. Unknown query fields, duplicated query credentials, and combined bearer/query credentials are rejected.                                                                                                        |
| Unsupported transport      | Upgrade headers, unsupported RPC paths, arbitrary REST, streaming, and WebSocket routes are rejected.                                                                                                                                                                                                                                           |
| Bounded inputs             | Request body, response body, batch count, method name, IDs, policy arrays, and policy metadata have explicit bounds. No unbounded RPC payload is persisted.                                                                                                                                                                                     |
| Failure/retry              | One upstream fetch with a 15-second signal timeout. No automatic transaction retries. Storage failure never forwards through a fail-open path.                                                                                                                                                                                                  |
| D1 outbox                  | Snapshot acknowledgement includes both ID and data, so newer aggregate data cannot be deleted by an older in-flight flush. D1 is an asynchronous operator-owned projection, not the quota authority. Workerd/alarm/interruption behavior remains a runtime check.                                                                               |
| Deployment                 | Same namespace identity is used for both networks. SQLite migrations and bindings are declared. Secrets are absent from source config. Actual Cloudflare setup/dry-run/runtime evidence belongs to the implementation validation.                                                                                                               |

## Pricing verification

The current [official credits reference](https://www.helius.dev/docs/billing/credits)
was retrieved during this review. It agrees with the registered supported groups:
standard and listed archival calls cost 1, getProgramAccounts costs 10,
getProgramAccountsV2 and priority estimates cost 1, DAS costs 10, and transfers costs 10. getTransactionsForAddress uses 10 per 100 returned full records, rounded up
with a minimum, or 10 flat for signatures. Its documented failed API responses are
free. Unknown and beta plan-dependent methods are denied. REST/streaming/bundle
methods outside V1 are not implicitly assigned a cost.

Provider rate caps for RPC/DAS and special sendTransaction/getProgramAccounts calls
match the conservative Free-tier defaults. Operator-specific subscription capacity
and direct Helius requests remain outside enforcement.

## Executed evidence and limits

- Existing main Vitest suite passed 47/47 in this review before parent remediation.
- The two finding probes bundled and executed the actual core/upstream source in memory.
- The month-reset probe used the actual ScopeStore with Node's real SQLite adapter.
- Pure expression probe verified the compact result/error XOR expression behaves as intended.
- No real Helius billing, Cloudflare deployment, paid credential, or arbitrary upstream host was used.

The tests' Promise-based SQLite quota probe is not a substitute for actual concurrent
Worker/DO runtime testing. No claim about production throughput, durability under
process termination, D1 delivery timing, or official SDK protocol compatibility is
made by this review. The exact upstream license, dependency lockfile, clean install,
full CI, browser journey, and local Cloudflare execution are release evidence checks,
not security facts inferred from this source review.

## Independent remediation re-review

Follow-up review on 2026-11-29 re-read the modified source and executed the actual
new regression suites. `tests/gateway.test.ts` and `tests/upstream.test.ts` passed
16/16. The singleton HTTP array tests prove both restricted methods are rejected
before fetch or credit use, with the original JSON-RPC ID retained. The new response
normalizer rejects both fully percent-encoded and repeatedly percent-encoded dummy
keys. Its cumulative decode-work budget is finite and fails closed on exhaustion.
The two original findings are therefore fixed for the reproduced cases.

The coordinator now imports the same full SQL file used by D1 migrations and
prepares each current statement in a DB.batch. This removes divergence between the
minimal alarm-created table and the declared views/index. I independently executed
the exact split statements twice against real local SQLite. The operation was
idempotent; projections, projections_kind, credentials, audit_logs, and
aggregated_usage existed. A dummy credential projection returned its UUID, hash,
and status through the credentials view. This is SQL/bootstrap proof, not proof of
D1's live transaction or alarm behavior.

The full main suite then returned 50 passes and one failure in a newly added test:
`does not apply an unrelated provider category cap to a read request` in
`tests/quotas.test.ts`. A category whose existing rolling usage exceeds an
administrator-lowered cap is checked even when a new call consumes zero requests
in that category. `used + count > limit` with count zero therefore blocks an
unrelated read request. This is a short-lived availability/administration defect,
not a quota-overspend bypass. The parent has been notified. Skip irrelevant zero-
count category checks; doing so also removes their unnecessary hot-path queries.
The full suite is not green at this re-review point and this finding remains open
until independently rerun after remediation.

## Final local-source re-review result

At 21:58:33 local time on 2026-11-29, I re-read the final rate-check loop and reran
the complete ordinary Vitest suite against current source. All 51 tests passed
across six files. The loop now skips zero-count scopes before querying their
rolling usage. The previously failing cap-change regression passed.

All three reproduced findings have a local-source remediation and a passing
regression at this point:

| Finding                                         | Final reviewed status                                                                               |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Singleton provider-unsupported JSON-RPC batches | Fixed; both methods reject singleton arrays before forwarding or quota charge while preserving IDs. |
| Percent-encoded upstream credential reflection  | Fixed for fully/repeatedly encoded test cases; bounded normalization fails closed.                  |
| Unrelated category cap blocks a zero-count read | Fixed; irrelevant category checks are skipped and ordinary suite is green.                          |

No additional implementation edits were made by this reviewer. This confirms
these fixes and the ordinary suite; it does not approve a release. Official SDK
protocol, clean dependency installation, actual local Cloudflare runtime, D1 alarm
behavior, browser journey, and performance evidence remain governed by their real
execution results. Environmental blockers cannot be replaced by this source review.
