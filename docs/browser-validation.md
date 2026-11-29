# Dashboard browser validation

The Playwright suite runs the built dashboard against two isolated local Cloudflare
runtimes with synthetic administrator/provider credentials and mocked Helius calls.
It does not deploy or use real credentials. Selected browser requests are delayed
or rejected to test loading and error states.

## Run the checks

```bash
pnpm install --frozen-lockfile
pnpm --filter @rpc-scope/dashboard build
pnpm exec playwright install chromium
pnpm test:browser
```

The [web server configuration](https://playwright.dev/docs/test-webserver) starts
separate loopback Miniflare instances on ports 8791 and 8792. The two projects use
desktop and mobile viewports, one worker and no retries. Stop any manual test
server using those ports before running the suite.

## Covered behavior

- Initial sign-in, failed authentication, loading and empty states.
- Settings updates and default-deny credential policies.
- Stable select and textarea labels, including generated credential URLs and saved descriptions.
- Credential creation, permitted RPC, method denial, rate rejection and budget exhaustion.
- Usage details, audit entries, rotation and revocation.
- Refresh failures/recovery, responsive widths, sign-out and reload authentication.
- No credential persistence in localStorage or sessionStorage.

## Results and artifacts

The operator reported CI passing after the label fixes. This session's local
browser attempt still stops at the localhost permission check, so it does not
supply a separate browser pass. Current evidence and remaining manual checks are
recorded in [verification.md](verification.md).

Playwright writes screenshots and error context under artifacts/browser-results
and its HTML report under artifacts/browser-report. CI uploads these as
`browser-failure-evidence` when a check fails. The test uses synthetic scoped
credentials only. Do not repoint this screenshot workflow at real credentials.
