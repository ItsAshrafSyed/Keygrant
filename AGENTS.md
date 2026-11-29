# Working on RPC Scope

Read ARCHITECTURE.md, docs/research.md, docs/security.md, and the current checklist
in .audit/build.todo.md before changing enforcement.

- The coordinator is the only policy/quota authority. Never authorize using D1 projections.
- Reserve both global and key budgets in one synchronous transaction before upstream I/O.
- Never retry RPC submissions. Never forward client paths, queries, headers, or destinations upstream.
- Fail closed on unknown methods/prices, unavailable policy storage, and invalid configuration.
- Keep upstream credentials in Worker Secrets. Do not print requests, URLs, payloads, or secrets.
- Every management client uses /api. Never implement a second policy or metering engine.
- Test whole-batch rejection, concurrent budgets, lifecycle changes, and secret redaction after edits.
- Run pnpm test, pnpm typecheck, pnpm lint, pnpm format:check, pnpm build, and pnpm test:runtime.
- Do not use real credentials, publish, or deploy without explicit authorization.
- Update the pricing version and linked sources together when modifying prices.
- Preserve LICENSE and third-party notices in packaged deployment templates.

The installable agent workflow is skills/rpc-scope/SKILL.md.
