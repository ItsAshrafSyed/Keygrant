# Third-party notices

The HTTP forwarding adapter in `apps/gateway/src/upstream.ts` derives from
[`helius-labs/helius-rpc-proxy`](https://github.com/helius-labs/helius-rpc-proxy),
`src/index.ts`, `handleRPC`, reviewed on 2026-11-29. The upstream repository
identifies its license as MIT. The upstream copyright belongs to its original
authors and is not replaced by the RPC Scope copyright.

Upstream's [LICENSE](https://github.com/helius-labs/helius-rpc-proxy/blob/main/LICENSE)
must accompany distributions of this adapter. Its exact notice could not be
retrieved in the restricted build environment. Public release is blocked until
that file has been retrieved verbatim and included as `licenses/helius-rpc-proxy.LICENSE`.

RPC Scope retains the upstream fixed Helius destination, Worker Secret binding,
JSON POST forwarding, proxy identification header, and generic failure behavior.
Its WebSocket implementation and arbitrary REST routing are excluded from V1.

Other dependencies retain their own licenses in npm package distributions.
