# rpc-scope CLI

Manage your own RPC Scope deployment. Run `rpc-scope --help` for commands. `init` creates a deployment project from the packaged Worker and dashboard. Deployment uses the pinned Wrangler dependency and your own Cloudflare authentication. Tokens are read through a hidden prompt or an owner-only file. Generated RPC credentials are delivered through owner-only files and are never printed to terminal output.

Build and run this package from the repository. npm publication is optional and
has not been performed. See `docs/verification.md` in the repository for current
validation evidence and the remaining checks.
