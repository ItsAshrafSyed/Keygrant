# Isolated staging validation

Use this guide to prepare a new isolated staging instance. An operator deployment
has already passed initial live checks; existing instances can continue with
[the current validation checklist](verification.md). Run the provisioning commands
below only when creating new resources with explicit operator authorization.

## Target and authorization

The checked-in `wrangler.staging.json` selects Worker **rpc-scope-staging**, D1
**rpc-scope-staging**, and the Worker's own **ScopeCoordinator** SQLite namespace.
There is no `script_name` linking the DO to production, no shared D1 ID, and no
custom-domain route. Logs, invocation logs and traces remain disabled. Production
`wrangler.json` remains unchanged. Workers deployment creates the isolated DO
namespace through migration v1; there is no separate manual namespace-create step.

Before running remote commands, confirm the Cloudflare account ID, staging name,
small credit cap and authorization for provisioning, deployment and paid test calls.
The authorization must include use of a dedicated Helius test key. This is a
reviewable preparation, not permission to execute the commands below.

A staging workers.dev endpoint is network-reachable after deployment. RPC and admin
operations remain authenticated. This does not publish the repository, npm packages
or a release. If the operator prohibits any reachable staging endpoint, stop before
deployment and agree on account access controls first.

## Authenticate, then provision only after authorization

Run in the repository root after dependency installation and Stage 1 validation:

```bash
export WRANGLER_SEND_METRICS=false
pnpm exec wrangler login
pnpm exec wrangler whoami
```

Select and verify the intended account. Set `CLOUDFLARE_ACCOUNT_ID` to that verified,
non-secret account ID in the terminal. OAuth login uses the local browser; never
paste Cloudflare API tokens or authorization codes into agent chat. For restricted
API-token workflows, use an account-scoped token stored securely outside shell
history, with Workers Scripts edit, D1 edit and account read access; verify required
Wrangler permissions against the account before use.

The following first remote mutation creates the dedicated staging database:

```bash
pnpm exec wrangler d1 create rpc-scope-staging --config wrangler.staging.json --binding DB --update-config
```

Inspect the updated staging configuration. Its DB binding must now have the UUID
returned for **rpc-scope-staging**, not an existing production database. Preserve
this updated configuration for later staging upgrades. Do not let automatic
provisioning choose resources silently.

```bash
pnpm exec wrangler d1 migrations apply DB --remote --config wrangler.staging.json
pnpm build
pnpm exec wrangler deploy --dry-run --config wrangler.staging.json --outdir artifacts/staging-worker
```

These commands apply only the projection migration to the selected staging D1.
The dry run validates bundling and bindings, not remote runtime correctness.

## Configure secrets without displaying them

Create a dedicated Helius API key using the operator's Helius dashboard. Do not
reuse a production key. Do not enter it into chat or command-line arguments.
In a normal interactive terminal, this command reads it with hidden input and
writes exclusive owner-only files in the ignored local state directory:

```bash
python3 - <<'PY'
import getpass, json, os, pathlib, secrets
os.umask(0o077)
directory = pathlib.Path('.rpc-scope/staging')
directory.mkdir(parents=True, exist_ok=True, mode=0o700)
key = getpass.getpass('Dedicated Helius testing API key (hidden): ').strip()
if not key:
    raise SystemExit('A dedicated testing key is required')
admin = secrets.token_hex(32)
with (directory / 'admin-token').open('x') as output:
    output.write(admin + '\n')
with (directory / 'secrets.json').open('x') as output:
    json.dump({'ADMIN_TOKEN': admin, 'HELIUS_API_KEY': key}, output)
PY
```

Do not enable shell tracing, print these files, or attach them to test artifacts.
Repeated execution intentionally refuses to overwrite an existing administrator
credential. Both secrets are attached in the same deployment:

```bash
pnpm exec wrangler deploy --config wrangler.staging.json --secrets-file .rpc-scope/staging/secrets.json
```

This is the deployment authorization boundary. Run only after the operator approves.
Record the returned staging URL and deployment version, without secret values.
Keep the admin file securely for clients; remove the local combined secrets file
once it is no longer needed. Cloudflare retains the deployed encrypted secrets.

## Set the test budget before issuing credentials

Use the returned staging HTTPS URL for `STAGING_URL` below. That variable contains
only a public origin, never a secret. Initialize management state under the private
staging directory, then set a **200-credit daily/monthly gateway budget**:

```bash
node packages/cli/dist/index.js init --directory .rpc-scope/staging/client --project . --url "$STAGING_URL" --admin-file .rpc-scope/staging/admin-token --json
cat > .rpc-scope/staging/settings.json <<'JSON'
{"dailyCredits":200,"monthlyCredits":200,"rps":5,"rpcRps":5,"dasRps":1,"sendRps":1,"programRps":1,"billingDay":1}
JSON
node packages/cli/dist/index.js settings update --directory .rpc-scope/staging/client --settings-file .rpc-scope/staging/settings.json --json
node packages/cli/dist/index.js status --directory .rpc-scope/staging/client --json
node packages/cli/dist/index.js keys create --directory .rpc-scope/staging/client --name staging-read --methods getHealth,getBalance --daily-credits 20 --credits 20 --rps 2 --expires 1d --json
```

Creation delivers the scoped credential to a protected local file. Its contents
must not be printed. No scoped key exists before the low global budget is set.
All networks share this budget. Direct Helius calls bypass gateway enforcement;
limit direct comparisons separately to a few read-only requests.

Use the dashboard at the staging origin's `/dashboard/` and enter the admin token
locally from its protected file. Use the same private client directory for MCP:

```bash
node packages/mcp/dist/index.js --directory .rpc-scope/staging/client
```

Start read-only; enable `--allow-write` only for individually approved management
operations. MCP must support explicit elicitation approval for writes. CLI/MCP
management operations use the staging API. **Do not use their deployment tools**
for this run: the source project's default Wrangler target is not staging. Deploy
only with the explicit staging config command above.

## Live test evidence to capture after authorization

Record deployment/config revision, official pricing version, non-secret resource
IDs, timestamps, and the before/after Helius and Cloudflare usage totals.

1. Create restricted credentials, authenticate, deny an unauthorized method and a
   mixed-authority batch, then verify no rejected call reaches Helius.
2. Exercise a two-RPS key, small daily/monthly caps independently, and a low global
   cap shared across two keys. Check exact admitted counts and credit deltas.
3. Use near-term ISO expiration through a policy update; test rotation and
   revocation immediately with old/new secrets. No real transaction is submitted.
4. Run only small bounded concurrent quota trials on Helius. All 10–500 RPS load
   testing uses the local mocked upstream, never a real provider key.
5. Compare dashboard, CLI and MCP usage/audit/lifecycle results. MCP output must
   contain protected file paths, not raw generated or upstream credentials.
6. Compare a few identical read-only direct Helius and gateway calls. Keep credentials
   in headers or protected local files, not printed URLs. Separate network latency
   from gateway overhead and do not call this a high-throughput benchmark.
7. Compare estimated credits with observable Helius records, allowing billing lag and
   separately recorded direct calls. Estimates are not authoritative provider bills.
8. Capture Cloudflare Worker CPU/request, DO request/duration/SQL row metrics and D1
   row/storage metrics for the isolated resources. Compare with the model; do not
   infer actual billed writes solely from Node SQLite logical changes.
9. Revoke test credentials. Any deletion of staging resources needs separate approval.

If any invariant fails, stop live traffic, preserve redacted evidence, fix the cause,
and add a mocked regression before retesting. No live results are claimed yet.

Command references: [Wrangler D1](https://developers.cloudflare.com/workers/wrangler/commands/d1/),
[secrets](https://developers.cloudflare.com/workers/configuration/secrets/), and
[isolated environments](https://developers.cloudflare.com/workers/wrangler/environments/).
The installed Wrangler 4.95.0 help confirms `--update-config`, `--binding` and
`deploy --secrets-file`; this workflow does not require a dependency upgrade.
