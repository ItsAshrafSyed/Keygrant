# Third-party notices

The HTTP forwarding adapter in `apps/gateway/src/upstream.ts` derives from
[`helius-labs/helius-rpc-proxy`](https://github.com/helius-labs/helius-rpc-proxy),
`src/index.ts`, `handleRPC`, reviewed on 2026-11-29.

The upstream MIT license, including Copyright 2023 Helius Labs, is included in
`licenses/helius-rpc-proxy.LICENSE`. The CLI and MCP build scripts copy this notice
and the upstream license into their distributions. Retain both when redistributing
the adapter. The upstream copyright remains with its original authors.

RPC Scope retains the upstream fixed Helius destination, Worker Secret binding,
JSON POST forwarding, proxy identification header, and generic failure behavior.
Its WebSocket implementation and arbitrary REST routing are excluded from V1.

Other dependencies retain their own licenses in npm package distributions.
