# Keygrant

One Helius subscription. Multiple scoped credentials. Control access and estimated credit consumption from your own Cloudflare account.

Keygrant extends [Helius's official RPC proxy](https://github.com/helius-labs/helius-rpc-proxy) with individually revocable credentials, method permissions, daily and monthly budgets, rate limits, and administration. Developers and agents use ordinary Solana RPC URLs. Your upstream Helius key stays in Worker Secrets.

Keygrant V1 is available for self-hosted deployment from source. CI has been reported passing, and initial live staging checks have confirmed an authorized RPC request, method rejection, and usage accounting. See [verification status](docs/verification.md) for the evidence and remaining validation checklist.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https%3A%2F%2Fgithub.com%2FItsAshrafSyed%2Frpc-scope)

The button deploys this repository into your Cloudflare account. Supply `HELIUS_API_KEY` and a locally generated random `ADMIN_TOKEN` as secrets. No Keygrant account, external control plane, or vendor-operated infrastructure is involved.

## What is included

- Mainnet and devnet HTTP JSON-RPC and DAS with default-deny permissions.
- Read-only, read/submit, DAS/NFT, indexer, AI agent, and custom method templates.
- Cryptographically random credentials, hashed storage, rotation, expiration, and revocation.
- Atomic deployment and credential budgets plus rolling per-key/global/provider-category rate limits.
- A versioned Helius price registry with conservative reservation and documented reconciliation.
- A same-origin React dashboard, npm CLI package, and official TypeScript SDK MCP server.
- Usage estimates, rejection reasons, latency aggregates, and administrator audit logs without RPC payload storage.

One Worker serves the gateway, dashboard, and management API. A SQLite Durable Object serializes policy changes and quota admission. D1 stores retryable projections for credentials, policies, audits, and aggregate usage. Read the [architecture](ARCHITECTURE.md), [request-path operation trace](docs/request-path.md), [estimated infrastructure costs](docs/costs.md), and [confirmed upstream capabilities](docs/research.md).

## Try the dashboard locally without accounts

Use a normal terminal with npm/GitHub access and permission to run localhost
servers. No Cloudflare login or Helius key is required for this mocked test runtime.

```bash
pnpm install
pnpm --filter @keygrant/dashboard build
node tests/browser/server.mjs --port 8791
```

Open `http://127.0.0.1:8791/dashboard/`. The test administrator token is
`browser-test-admin-browser-test-admin-browser-test-admin-browser-test-admin-`.
This is a public dummy credential used only by the loopback test harness. Never
use it on a deployed instance. Create scoped keys, edit policies and inspect usage;
RPC calls use mocked responses, not real Solana data. State is temporary and resets
when this test server restarts. Stop it with Ctrl+C before running browser tests.

For automated end-to-end checks:

```bash
pnpm build
pnpm test:runtime
pnpm test:mcp
pnpm test:journey
pnpm exec playwright install chromium
pnpm test:browser
```

If CI fails on missing inputs, follow [CI recovery](docs/ci-recovery.md). Real
staging deployment has a separate [secure staging guide](docs/staging-validation.md)
and requires explicit resource/test authorization. A local mock pass does not
establish live Helius or production readiness.

## Deploy from source

Use Node 22.13 or newer, pnpm, a Cloudflare account, and your existing Helius key.

```bash
pnpm install
pnpm build
pnpm exec wrangler login
# Deployment changes your Cloudflare account. Run when ready.
pnpm exec wrangler deploy
pnpm exec wrangler secret put ADMIN_TOKEN
pnpm exec wrangler secret put HELIUS_API_KEY
```

Generate the admin token locally with `openssl rand -hex 32` and retain it in your password manager. Enter secrets at Wrangler's prompts. Never put their values into command arguments, a Git commit, or an agent conversation. The first deployment rejects RPC until secrets are set. Wrangler provisions D1 automatically; the coordinator creates its projection table on first alarm.

Open `https://YOUR-WORKER/dashboard/`, enter your admin token, set global budgets/rates, then create credentials. The dashboard shows the credential and its mainnet/devnet URLs once. Copy them to the intended recipient through your secure channel. The dashboard supports updates, rotation, revocation, usage detail, audit logs, and settings. Browser refresh logs out.

See [deployment and upgrades](docs/deployment.md) for local development, custom domains, one-click setup, and rotation. The [rename notes](docs/deployment.md#keygrant-naming-and-existing-deployments) explain the fresh Keygrant resource names and separate local configuration.

## Standard Solana clients

```typescript
import { Connection } from '@solana/web3.js';
const connection = new Connection(
  'https://rpc.example.com/?api-key=scope_YOUR_GENERATED_CREDENTIAL',
);
```

Use `/devnet?api-key=...` for devnet. Clients that support custom headers can send `Authorization: Bearer scope_...` instead of a query key. The role must include every RPC method the client calls. WebSocket subscriptions are not supported; a client's subscription methods will fail.

## CLI

The distributable package is `packages/cli`. Until npm publication, use the built local entry point `node packages/cli/dist/index.js` in place of `keygrant`. After publication:

```bash
npx keygrant init
npx keygrant deploy --yes
keygrant configure upstream --secret-file /secure/helius-key --yes
keygrant keys create --name frontend-dev --role read-only --credits 250000 --rps 10 --expires 30d
keygrant keys list --json
keygrant keys update frontend-dev --policy-file policy.json
keygrant keys rotate frontend-dev --yes
keygrant keys revoke frontend-dev --yes
keygrant usage --key frontend-dev
keygrant status
keygrant doctor
```

`init` uses a hidden admin-token prompt and includes a self-contained deployment template. `--admin-file` supports owner-only secret files for automation. Newly issued credentials are delivered to new owner-only local files; commands print the path. All commands support JSON output. The deployment URL and target project are explicit local configuration. See [client reference](docs/clients.md).

## MCP and agents

The local server uses the official TypeScript MCP SDK and your deployment's management API. It defaults to read-only. Privileged operations require local opt-in and explicit approval. Raw upstream keys never enter MCP; configuration reads an owner-only local file. Newly generated credentials are saved locally, and MCP returns only their location.

[Install MCP for Codex or Claude](docs/mcp.md). [Install the repository agent skill](skills/keygrant/SKILL.md). Repository behavior is documented in [AGENTS.md](AGENTS.md).

## Security and credit limitations

Keygrant's estimates are not authoritative Helius billing. Calls made directly to Helius or another deployment cannot be restricted or accounted for. Uncertain outcomes retain the reserved amount. Only explicitly documented response-based pricing is refunded. Unknown methods or prices fail closed. The complete supported method list and current version are available in authenticated `/api/catalog` and [the registry](packages/core/src/index.ts).

There are no automatic retries, arbitrary upstream destinations, or fail-open paths. Batches are validated in full before forwarding. Keygrant does not support REST Enhanced/Parsed Events APIs, historical-account beta methods, WebSockets, LaserStream, gRPC, delegation, multiple providers, caching, failover, payments, or capacity reservations. Read the [security model](docs/security.md) and [credit model](docs/credits.md).

Cloudflare charges separately for Worker requests/CPU, Durable Object requests/storage/duration, and D1 reads/writes/storage beyond plan allowances. The coordinator processes every admission and settlement; D1 projections add writes. No free-tier or throughput guarantee is made. Review [Cloudflare costs](docs/deployment.md#infrastructure-costs) against your workload.

## Develop and contribute

```bash
pnpm install
pnpm test
pnpm test:dashboard
pnpm typecheck
pnpm lint
pnpm format:check
pnpm build
pnpm test:cli
pnpm test:mcp
pnpm test:runtime
pnpm test:journey
pnpm exec playwright install chromium
pnpm test:browser
pnpm benchmark:local --count 500
```

Ordinary tests use mocked Helius and real local SQLite; no paid credentials are needed. Runtime tests use Miniflare with mocked upstream calls. `pnpm benchmark --url ... --credential-file ...` targets an explicitly chosen staging deployment and can consume Helius credits. It reports successes, errors, rejections, and latency separately. See [verification](docs/verification.md), [the mocked runtime benchmark](docs/benchmark-method.md), and [cost estimates](docs/costs.md).

For local development, copy `.dev.vars.example` to `.dev.vars`, use dummy provider credentials with mocked tests, or enter your own credentials locally when explicitly authorized. `pnpm dev` builds the dashboard and starts Wrangler's local Worker with local D1/DO storage. Never point development at production data.

Contributions should include behavior tests for security or billing changes, synchronized docs, and the relevant checks above. Read AGENTS.md before modifying quota enforcement. Keygrant is MIT licensed; retain [third-party notices](THIRD_PARTY_NOTICES.md).
