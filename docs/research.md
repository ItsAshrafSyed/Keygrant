# Upstream review

Reviewed 2026-11-29. These are source observations, not production measurements.

## Official proxy

[Helius RPC Proxy](https://github.com/helius-labs/helius-rpc-proxy) is a small Worker.
Its [HTTP handler](https://raw.githubusercontent.com/helius-labs/helius-rpc-proxy/main/src/index.ts)
constructs a Helius URL, injects `HELIUS_API_KEY`, forwards JSON, and returns the response.
The same file implements WebSocket forwarding, buffers, and keepalive timers.
Its README documents CORS and infrastructure restrictions. It has no per-client
credential registry, credit ledger, or authenticated management API.

RPC Scope adapts that HTTP path. The upstream query concatenation and arbitrary
REST paths cannot be reused with scoped credentials. The gateway replaces them
with fixed network destinations and an allowlist. WebSockets are intentionally
rejected. MIT attribution is in THIRD_PARTY_NOTICES.md, and the upstream notice
is included in licenses/helius-rpc-proxy.LICENSE.

## Credits and provider limits

Use the [current credits reference](https://www.helius.dev/docs/billing/credits),
not an old blog post or the pricing page's older archival summary. At review,
standard and listed archival calls cost 1 credit. `getProgramAccounts` costs 10,
`getProgramAccountsV2` and priority estimates cost 1, and DAS methods cost 10.
`getTransfersByAddress` costs 10. Beta historical-account pricing depends on plan
and can change, so V1 rejects those methods.

[getTransactionsForAddress](https://www.helius.dev/docs/api-reference/rpc/http/gettransactionsforaddress)
returns at most 1,000 records. The default response type is signatures. Signatures
cost 10 flat. Full data costs 10 per 100 records, rounded up with a 10 minimum;
documented failed responses are free. V1 reserves conservatively, then reconciles
only a valid correlated JSON-RPC response. An omitted response type is reserved
at the full upper bound and reconciled as signatures. This can reject a request
that Helius could bill for fewer credits, but cannot spend unreserved allowance.

[Provider rate limits](https://www.helius.dev/docs/billing/rate-limits) have RPC
and DAS categories, plus sendTransaction and getProgramAccounts caps. V1's defaults
are conservative Free-tier values. Operators must set their actual shared limits.
Historical batches allow up to 100 getTransaction items, 10 other archival items;
getTransactionsForAddress and getTransfersByAddress cannot be batched. V1 permits
registered JSON-RPC batches only within these bounds.

[Authentication](https://www.helius.dev/docs/api-reference/authentication) uses
`api-key` on fixed [mainnet/devnet endpoints](https://www.helius.dev/docs/llms.txt).
RPC Scope generates unrelated credentials. Helius receives only its upstream key.
Helius's project restrictions are additional provider controls and cannot replace
RPC Scope's authenticated admission. An IP restriction must accommodate actual
Worker egress; deployment does not promise a dedicated static address.

## Technical limits

One coordinator makes global/key quota transactions exact but concentrates load.
There is no capacity promise before a Cloudflare runtime load test. D1 projections
lag enforcement and retry through a durable outbox. An upstream timeout is an
unknown billing outcome and retains its estimate. No request is automatically
retried. Requests made outside this gateway cannot be counted or restricted.
