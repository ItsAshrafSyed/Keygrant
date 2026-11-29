# RPC Scope MCP

Run `rpc-scope-mcp --directory /path/to/project` for a local stdio MCP server. It is read-only by default. Operators can restart it with `--allow-write` to allow privileged tools. Every write also requires an accepted human elicitation response for the exact operation. Clients without elicitation support fail closed. Newly issued credentials are saved in owner-only local files and are never returned in tool responses. Upstream secrets are read from owner-only files and provisioned through Wrangler.

This development build is not release-ready. See the repository’s
`docs/release-readiness.md` for missing upstream license, dependency, runtime, and
browser checks. It has not been published.
