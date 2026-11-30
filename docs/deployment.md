# Deploy and operate Keygrant

## One-click setup

Use the README's Deploy to Cloudflare button after the public repository is available.
The root `wrangler.json` declares the Worker, SQLite Durable Object, D1 database, and
static assets. The root package describes required secrets. The `.dev.vars.example`
contains empty names for the deployment UI, never example credentials.

Review the target Cloudflare account and Worker name. Supply your Helius key and a
random administrator token as encrypted secrets. Open `/dashboard/` after deployment.
No unprotected setup API can claim an instance before you do. Missing secrets fail closed.

## Deploy with CLI

Build packages locally or install the published `keygrant` package. Run `keygrant init`
and provide the deployment origin and project directory. Initialization never overwrites
existing local credentials. The package includes the bundled Worker, built dashboard,
Wrangler configuration, migrations, and notices.

Authenticate Cloudflare locally with the pinned Wrangler. Run `keygrant deploy --yes`
only after reviewing the target. The command deploys the Worker and provisions the admin
token using stdin. Configure the upstream key with an owner-only local file using
`keygrant configure upstream --secret-file /secure/helius-key --yes`. Keep `.keygrant/`
out of version control. Never paste a secret into shell arguments or agent chat.

## Agent-assisted setup

Follow [MCP installation](mcp.md), start read-only, and inspect local configuration and
health. Explicitly authorize configuration and deployment only when ready. Write tools
require local opt-in and per-operation approval. Helius input and generated credentials
stay in protected local files. MCP makes no calls to a vendor control plane.

## Change upstream credentials

Provision `HELIUS_API_KEY` with Wrangler's secure prompt, or run the CLI's configure command.
Existing Keygrant credentials remain valid because they are independent of the upstream
key. The CLI records an operator-reported upstream configuration action after success.
Direct Cloudflare secret changes cannot be observed by the gateway; administrators must
record those changes with POST `/api/upstream/audit` or retain Cloudflare's own audit log.
Keygrant never stores a Cloudflare API token or attempts to update its own Secrets via API.

Rotate `ADMIN_TOKEN` through Cloudflare and update your local protected admin-token file.
Existing dashboard sessions stop working on their next request. Sub-keys are unaffected.

## Upgrade and customize

Retain the same Worker and namespace identities to keep quota and credential state. Do not
delete or rename the coordinator, migration tag, or D1 binding to reset a failed deployment.
Run checks before upgrading. Back up the operator-owned D1 data and use Cloudflare's DO
recovery features as appropriate. Worker code rollbacks do not roll back quota state.

Use a custom domain through Cloudflare's Worker domain settings. Restrict administrative
access further with your own account controls if desired. Configure monitoring so request
URLs containing credentials are excluded. Logs and traces default off.

To add a method, confirm official price/rate/transport documentation, add its explicit entry,
update pricingVersion, add permission/pricing tests, and update docs. Unknown beta or
plan-dependent methods stay denied until pricing can be bounded safely. Do not reuse
arbitrary client-supplied hosts, queries, or REST paths.

## Infrastructure costs

Keygrant runs entirely in your Cloudflare account. Your Helius subscription is separate.
Cloudflare meters [Workers](https://developers.cloudflare.com/workers/platform/pricing/),
[Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/), and
[D1](https://developers.cloudflare.com/d1/platform/pricing/). Review their current plan
allowances and limits before deployment. There is no promise of free hosting.

Each RPC admission and settlement invokes the coordinator and writes accounting state.
Rejected traffic also costs infrastructure work. The coordinator alarm replicates aggregates
to D1 and retries failures. D1 projection history is retained until the operator deletes it;
DO usage/audit history is pruned after 90 days. One coordinator concentrates all admission
work. Set conservative RPS and measure on staging before raising it.

See [the operation-count and cost model](costs.md) before choosing limits. Durable
ledger writes can dominate the Cloudflare bill at higher volume.

## Keygrant naming and existing deployments

New configurations target Worker/D1 `keygrant`, or `keygrant-staging` with the
staging config. These are fresh resources. Deploying under the new names does not
transfer another Worker's credentials, quotas, audits or secrets. Provision and
configure the new instance before directing clients to it. Existing deployments
remain available under their original identifiers until the operator changes them.

CLI and MCP now use `.keygrant/`. Initialize that state with the new deployment's
origin and administrator token. Existing `.rpc-scope/` state remains ignored by Git
and is not read or moved automatically. The `scope_` credential prefix and HTTP
API routes are unchanged. Package and agent commands now use `keygrant` and
`keygrant-mcp`.

GitHub links still use the actual repository URL, ItsAshrafSyed/rpc-scope. Update
those links after the repository itself is renamed. No cloud provisioning, package
publication or repository rename is performed by this code change.
