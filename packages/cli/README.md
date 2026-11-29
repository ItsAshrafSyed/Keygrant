# rpc-scope CLI

Manage your own RPC Scope deployment. Run `rpc-scope --help` for commands. `init` creates a deployment project from the packaged Worker and dashboard. Deployment uses the pinned Wrangler dependency and your own Cloudflare authentication. Tokens are read through a hidden prompt or an owner-only file. Generated RPC credentials are delivered through owner-only files and are never printed to terminal output.

This development build is not release-ready. See the repository’s
`docs/release-readiness.md` for missing upstream license, dependency, runtime, and
browser checks. It has not been published.
