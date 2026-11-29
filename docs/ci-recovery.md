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
