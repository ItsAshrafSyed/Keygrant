# Manage RPC Scope with the CLI and MCP

## Initialize local configuration

Build the repository with `pnpm build`. The CLI package includes a compiled gateway, dashboard, migrations, and notices. It can initialize a deployment project without a repository clone after publication. No package has been published as part of this implementation.

Run the built CLI locally:

```sh
node packages/cli/dist/index.js init --url https://rpc.example.com --project ./my-deployment
```

Enter an administrator token in the hidden prompt, or press Enter to generate one. For automation, supply `--admin-file /path/to/token` instead. The file must be owned by your user and have mode `0600` or stricter. Never pass tokens as command-line values.

The CLI stores configuration in `.rpc-scope/config.json` and the administrator token in `.rpc-scope/admin-token`. The directory has mode `0700`. Files have mode `0600`. Add `.rpc-scope/` to your backup and secret-management policy. Do not commit the directory.

The configured URL must be an HTTPS origin. Local development also permits HTTP on localhost, `127.0.0.1`, and `::1`. Embedded credentials, URL paths, query strings, and fragments are rejected.

## Deploy and configure Helius

Authenticate Wrangler to your own Cloudflare account locally. Then run:

```sh
rpc-scope deploy --yes
rpc-scope configure upstream --secret-file /absolute/path/to/helius-key --yes
rpc-scope doctor
```

Use `node packages/cli/dist/index.js` instead of `rpc-scope` when running a repository build. The deployment command uses the pinned local Wrangler dependency. It does not download an unpinned executable. The operator must authorize deployment. The key file must be owner-only. The CLI sends its contents to Wrangler through stdin, provisions `HELIUS_API_KEY` as a Worker Secret, and records an upstream configuration action through the management API. Direct changes in Cloudflare cannot be observed by this audit action.

`deploy` provisions `ADMIN_TOKEN` from the local protected file after deploying the Worker. A newly deployed Worker denies management access until the token is configured. D1 initialization occurs in the gateway. Review the project configuration and Cloudflare costs before deployment.

Use the Cloudflare dashboard or a protected local editor to retrieve the administrator token for dashboard login. MCP never returns the token.

## Manage credentials

```sh
rpc-scope keys create --name frontend-dev --role read-only --credits 250000 --rps 10 --expires 30d
rpc-scope keys list --json
rpc-scope keys update frontend-dev --policy-file ./policy.json
rpc-scope keys rotate frontend-dev --yes
rpc-scope keys revoke frontend-dev --yes
rpc-scope usage --key frontend-dev --json
rpc-scope status
rpc-scope audit
rpc-scope settings get
rpc-scope settings update --settings-file ./settings.json
```

`--credits` sets the monthly allocation. `--daily-credits` sets a daily allocation. At least one allocation is required. `--methods getBalance,getAccountInfo` overrides a role's permitted methods. Supported role names are `read-only`, `read-submit`, `das-nft`, `indexer`, `ai-agent`, and `custom`. A custom role needs explicit methods. The API validates all policies.

Updates replace the complete policy. List the current metadata before editing. Use a credential ID when names are ambiguous. The CLI refuses to guess between duplicate names.

Creation and rotation return the path to a new owner-only JSON file in `.rpc-scope/credentials/`. The file contains the raw credential and standard mainnet and devnet RPC URLs. Terminal output and `--json` output contain only the credential ID, name, and file path. Share the RPC URL through your own secret-delivery process. If file delivery fails after creation, rotate the credential to recover. Raw credentials cannot be retrieved from the gateway.

Example policy file:

```json
{
  "name": "frontend-dev",
  "description": "Development application",
  "methods": ["getBalance", "getAccountInfo"],
  "rps": 10,
  "dailyCredits": 10000,
  "monthlyCredits": 250000,
  "expiresAt": null
}
```

All commands accept `--directory /path/to/local/configuration` and `--json`. Read operations require access to the protected administrator file. The CLI sends the token only in an HTTP Authorization header. Requests are never retried automatically.

## Install the local MCP server

Build `packages/mcp` after `packages/cli`. The official TypeScript MCP SDK is a runtime dependency. The server uses stdio and connects only to your configured deployment.

For Codex, add this server to your MCP configuration:

```toml
[mcp_servers.rpc-scope]
command = "node"
args = ["/absolute/path/to/rpc-scope/packages/mcp/dist/index.js", "--directory", "/absolute/path/to/local/project"]
```

For Claude, use the corresponding MCP server entry:

```json
{
  "mcpServers": {
    "rpc-scope": {
      "command": "node",
      "args": [
        "/absolute/path/to/rpc-scope/packages/mcp/dist/index.js",
        "--directory",
        "/absolute/path/to/local/project"
      ]
    }
  }
}
```

The default server is read-only. It exposes documentation, local validation, credential metadata, usage, audit, and health tools. The operator can restart it with `--allow-write` to enable initialization, deployment, upstream setup, credential lifecycle, and settings tools. Every privileged call also requires explicit user authorization for that specific operation through the MCP client's elicitation dialog. Clients without elicitation support cannot run privileged tools. Tool annotations do not enforce authorization. The server checks the local switch, validates the operation, and requires an accepted elicitation response before changing local files or the deployment.

The upstream configuration tool accepts only a local secret-file path. Never give an agent the raw Helius key. Newly issued credentials are written locally with exclusive creation and mode `0600`. MCP replies contain only the file path and safe metadata. An MCP client or agent with arbitrary local file access can still read local secrets. Scope that client's local permissions separately.

## Verify the client artifacts

Run these checks from the repository root:

```sh
pnpm test
pnpm build
node packages/cli/test-packaged.mjs
node packages/mcp/test-protocol.mjs
```

The packaged CLI check initializes a temporary project from the actual distributable. The MCP protocol check uses the installed official SDK client against the built stdio server. Both use temporary local files and no paid Helius credentials. Deployment commands are not executed by ordinary tests.
