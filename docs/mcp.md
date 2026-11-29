# Install the local MCP server

Build the repository with `pnpm install` and `pnpm build`. Initialize the local
CLI configuration first, or use the MCP initialization tool after enabling writes.
The official TypeScript SDK is a runtime dependency of `@rpc-scope/mcp`.

## Codex

Add the server to your MCP configuration with an absolute local entry point:

```toml
[mcp_servers.rpc_scope]
command = "node"
args = ["/absolute/path/rpc-scope/packages/mcp/dist/index.js", "--directory", "/absolute/path/your-project"]
```

Keep tokens out of the MCP config and environment. The server reads the protected
`.rpc-scope/` state in the selected directory. For a published package, install it
locally and use its `rpc-scope-mcp` executable instead of the source entry point.

## Claude

Register a local stdio server:

```bash
claude mcp add --transport stdio rpc-scope -- node /absolute/path/rpc-scope/packages/mcp/dist/index.js --directory /absolute/path/your-project
```

The equivalent desktop configuration uses `command: "node"` and the same args
under `mcpServers.rpc-scope`. Use paths on the machine running the agent.

## Privileged operations

Read-only is the default. Restart the server with `--allow-write` only when you intend
to grant privileged operations. Each write additionally requires the tool's explicit
confirmation string and an MCP elicitation approval for the displayed operation,
deployment, and policy. Denied, cancelled, or unsupported elicitation fails closed.
An agent-supplied confirmation string alone cannot authorize a write.

Ask the agent to inspect documentation, configuration, health, and usage first.
For deployment, approve the exact target shown by the tool. Cloudflare authentication
must already be configured locally. Enter upstream secrets into an owner-only local
file, then supply only that path. Never paste an upstream key or admin token into chat.

Tools cover documentation, initialization, configuration validation, deployment,
upstream secret configuration, credential creation/list/update/rotation/revocation,
usage, audit, settings, and health. They call the same management API as the dashboard.
Generated credentials are saved with exclusive creation and mode 0600 in the local
private state directory. Tool results expose the file path, never its secret content.
Read the file yourself or give it to the intended application through your secure process.

Run `pnpm test:mcp` after installation to exercise the actual official-SDK stdio
protocol without network or Helius credentials. The test checks read-only mode,
missing elicitation support, explicit approval, and non-disclosure of generated tokens.
