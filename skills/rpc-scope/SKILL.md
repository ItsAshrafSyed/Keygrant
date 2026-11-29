---
name: rpc-scope
description: Deploy and manage an operator-owned RPC Scope Helius gateway with its local CLI or MCP server.
---

# RPC Scope operator workflow

Read the repository's AGENTS.md, ARCHITECTURE.md, docs/security.md, docs/credits.md,
and docs/deployment.md before changing an instance. Find the repository at
https://github.com/ItsAshrafSyed/rpc-scope.

1. Inspect local configuration and the selected Cloudflare account. Confirm the
   intended project directory and deployment origin. Never infer authorization to
   deploy, change secrets, grant methods, raise budgets, rotate, or revoke keys.
2. Use read-only MCP tools or `rpc-scope status`, `doctor`, `usage`, and `keys list`
   first. Use `--json` for automation. Do not query private credential files merely
   to show their contents in a conversation.
3. Initialize through the CLI hidden prompt or MCP initialization tool. The local
   state directory must be owner-only and ignored by Git. Never use secret command
   arguments, raw credentials in tool input, or copied secrets in chat.
4. Build and validate before requesting deployment approval. Show the account,
   Worker, origin, global rates/budgets, and resulting policy to the operator.
5. For writes, require explicit operator authorization. MCP additionally needs the
   local `--allow-write` switch and successful per-operation elicitation approval.
   Keep the server read-only when no write is needed.
6. Configure Helius through Worker Secrets using secure Wrangler stdin or a protected
   local file. MCP receives only the file path. Rotation must preserve existing
   sub-key identities and quota state.
7. Create credentials using a minimal role and explicit daily/monthly budget,
   rate, and expiration. Do not grant transaction submission unless requested.
   Generated credentials belong in exclusive owner-readable local files; return
   their location without opening or exposing them.
8. Validate the operator's deployment with health/status and an explicitly authorized
   low-cost staging RPC call. Never use paid credentials or send a transaction merely
   to test a deployment. Never retry transaction submission automatically.
9. Report verified behavior, estimated credit limitations, direct-Helius traffic
   exclusions, pending work, and any incomplete checks. Keep docs synchronized.

For modifications, run the relevant tests plus typecheck/lint/build. Preserve
atomic global/key reservations, whole-batch default deny, fixed upstream routing,
fail-closed behavior, and third-party notices. Never replace the management API
with direct D1 writes.

Install this directory under your agent's skill directory, such as
`~/.codex/skills/rpc-scope` or `.claude/skills/rpc-scope`, retaining this SKILL.md.
