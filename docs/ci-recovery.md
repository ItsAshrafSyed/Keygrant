# Fix the initial CI failures

The runtime test imports Zod from the workspace root. pnpm isolates workspace
packages, so a dependency declared only in gateway/core is not available to root
tests. Root devDependencies now explicitly declare the same Zod version, 3.25.76.
Do not fix this by enabling hoisting or suppressing TypeScript errors.

The release check is intentionally failing because the genuine dependency lockfile
and exact upstream license are not committed. The sandbox cannot download them.
A manual workflow can obtain both on GitHub's network-enabled runner without
credentials for Helius, Cloudflare or npm publishing.

1. Push the root dependency fix and `.github/workflows/prepare-release-inputs.yml`
   to the repository's default branch.
2. Open GitHub Actions, select **Prepare release inputs**, and choose **Run workflow**
   on that branch. It has read-only repository permissions and does not push commits,
   deploy resources, publish packages, or run install scripts.
3. Download the **rpc-scope-release-inputs** artifact from the completed run. Extract
   it into the repository root. It contains pnpm-lock.yaml, the exact license bytes,
   and a provenance JSON file with upstream revision and SHA-256.
4. Verify the license against the recorded upstream revision. Update
   THIRD_PARTY_NOTICES.md with that revision and remove its obsolete retrieval-blocked
   statement. Do not substitute RPC Scope's license or alter upstream copyright.
5. Run the checks below and commit the files. Rerun CI. Other unexecuted runtime or
   protocol checks may expose additional failures; this does not claim a green build.

```bash
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test:release
pnpm build
pnpm verify:clean # after committing the actual files and code
```

Once the genuine lockfile is committed, change the main CI installation from
`pnpm install --no-frozen-lockfile` to `pnpm install --frozen-lockfile`. Keep the release
gate enabled. A preparation workflow pass only confirms the required files exist;
it is not runtime, browser, benchmark or release-readiness validation.

## Runtime compatibility-date failure

The pinned Miniflare uses workerd 1.20260526.1. The previous November 29
compatibility date exceeded that runtime's supported range and prevented all runtime
tests from starting. Both Worker configurations now use 2026-05-26, and the test
harness reads the date from wrangler.json. A regression test rejects configuration
dates newer than the pinned runtime release and checks that staging matches.
Upgrade the runtime and review compatibility changes before advancing that date.

## Generate missing inputs in your own terminal

If local internet access works, the manual workflow is optional:

```bash
pnpm install --lockfile-only --no-frozen-lockfile
mkdir -p licenses
curl --fail --location https://raw.githubusercontent.com/helius-labs/helius-rpc-proxy/main/LICENSE --output licenses/helius-rpc-proxy.LICENSE
node scripts/check-release.mjs
```

Review the upstream notice and update attribution as described above, then commit
the generated lockfile and retrieved license. CI cannot see uncommitted local files.

## Runtime starts, but RPC calls return 502 with zero upstream calls

Workers does not support fetch redirect mode `error`. The previous adapter used
that Node-supported mode, which workerd rejects before sending a request. The
adapter now uses `manual`; its existing non-success status check rejects redirects
without following Location, revealing credentials, or retrying transactions.
See [Cloudflare Request semantics](https://developers.cloudflare.com/workers/runtime-apis/request/).

A regression covers 301/302/303/307/308 and a runtime case verifies a single
attempt, generic rejection and retained charge. The Node tests and full type check
pass; the runtime suite must still rerun on a host with localhost permission.
Keep the runtime CI check: it caught a production incompatibility that Node mocks
and TypeScript did not catch. It uses a mocked provider and needs no paid RPC key.

## Browser timeout finding the role template

Playwright exact label matching included the option text inside the select's
wrapping label. The form was present, but its implicit label did not equal
`Role template`. The select now has that explicit aria-label, and browser tests
assert visibility and the selected custom value. CI uploads browser failure
screenshots and error context as `browser-failure-evidence`. Type checking, lint,
four dashboard tests and the dashboard build pass locally; desktop/mobile browser
execution must still be confirmed on the unrestricted CI runner.

The issued credential dialog had the same problem: textarea value text became
part of the implicit label. All three credential/URL fields and the prefilled
description now have explicit labels. Browser assertions cover all issued labels
and the persisted description when editing. The remaining exact label lookups
were audited; they target inputs or the already corrected select. Four dashboard
tests, full TypeScript, lint and dashboard build pass; browser execution still
requires an unrestricted localhost runtime.
