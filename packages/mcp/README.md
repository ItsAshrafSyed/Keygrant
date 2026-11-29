# RPC Scope MCP

Run `rpc-scope-mcp --directory /path/to/project` for a local stdio MCP server. It is read-only by default. Operators can restart it with `--allow-write` to allow privileged tools. Every write also requires an accepted human elicitation response for the exact operation. Clients without elicitation support fail closed. Newly issued credentials are saved in owner-only local files and are never returned in tool responses. Upstream secrets are read from owner-only files and provisioned through Wrangler.

Build and run this package from the repository. npm publication is optional and
has not been performed. See `docs/verification.md` in the repository for current
validation evidence and the remaining checks.
