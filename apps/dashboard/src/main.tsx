import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import {
  credentialSchema,
  settingsSchema,
  type Credential,
  type Policy,
  type Settings,
} from '../../../packages/core/src/index';
import {
  auditSchema,
  catalogSchema,
  issuedSchema,
  keysSchema,
  readableError,
  request,
  statusSchema,
  usageSchema,
  type Catalog,
  type Issued,
  type Usage,
} from './api';
import { PolicyForm } from './PolicyForm';
import { UsageView } from './UsageView';
import './style.css';

type Page =
  | { kind: 'overview' | 'keys' | 'create' | 'audit' | 'settings' }
  | { kind: 'edit' | 'usage'; key: Credential };
type Audit = { id: string; at: string; action: string; target: string };
const date = (value: string | null) =>
  value ? new Date(value).toLocaleString() : 'Never';
function App() {
  const [token, setToken] = useState('');
  const [draftToken, setDraftToken] = useState('');
  const [page, setPage] = useState<Page>({ kind: 'overview' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [keys, setKeys] = useState<Credential[]>([]);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [upstream, setUpstream] = useState(false);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [keyUsage, setKeyUsage] = useState<Usage | null>(null);
  const [audits, setAudits] = useState<Audit[]>([]);
  const [issued, setIssued] = useState<Issued | null>(null);
  const [copied, setCopied] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (issued && dialog.current && !dialog.current.open)
      dialog.current.showModal();
  }, [issued]);
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (problem) {
      setError(readableError(problem));
    } finally {
      setBusy(false);
    }
  }
  async function refresh(auth = token) {
    const [status, newCatalog, newKeys, newUsage, newAudit] = await Promise.all(
      [
        request(auth, 'status', statusSchema),
        request(auth, 'catalog', catalogSchema),
        request(auth, 'keys', keysSchema),
        request(auth, 'usage', usageSchema),
        request(auth, 'audit', auditSchema),
      ],
    );
    setCatalog(newCatalog);
    setSettings(status.settings);
    setUpstream(status.upstreamConfigured);
    setKeys(newKeys);
    setUsage(newUsage);
    setAudits(newAudit);
  }
  function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run(async () => {
      await refresh(draftToken);
      setToken(draftToken);
      setDraftToken('');
    });
  }
  function logout() {
    setToken('');
    setDraftToken('');
    setIssued(null);
    setCopied('');
    setKeys([]);
    setAudits([]);
    setUsage(null);
    setKeyUsage(null);
    setSettings(null);
    setCatalog(null);
    setError('');
    setPage({ kind: 'overview' });
  }
  function navigate(next: Page) {
    setPage(next);
    setError('');
  }
  async function savePolicy(policy: Policy) {
    await run(async () => {
      if (page.kind === 'edit')
        await request(
          token,
          'keys/' + page.key.id,
          credentialSchema,
          'PUT',
          policy,
        );
      else {
        const result = await request(
          token,
          'keys',
          issuedSchema,
          'POST',
          policy,
        );
        setIssued(result);
        setCopied('');
      }
      setPage({ kind: 'keys' });
      await refresh();
    });
  }
  function rotate(key: Credential) {
    if (
      !window.confirm(
        `Rotate ${key.policy.name}? Its current RPC credential stops working immediately. Requests already admitted may finish.`,
      )
    )
      return;
    void run(async () => {
      const result = await request(
        token,
        `keys/${key.id}/rotate`,
        issuedSchema,
        'POST',
      );
      setIssued(result);
      setCopied('');
      await refresh();
    });
  }
  function revoke(key: Credential) {
    if (
      !window.confirm(
        `Revoke ${key.policy.name}? Its RPC credential will stop accepting new requests. Revocation cannot be undone.`,
      )
    )
      return;
    void run(async () => {
      await request(token, `keys/${key.id}/revoke`, credentialSchema, 'POST');
      await refresh();
    });
  }
  function openUsage(key: Credential) {
    setKeyUsage(null);
    setPage({ kind: 'usage', key });
    void run(async () => {
      setKeyUsage(
        await request(
          token,
          'usage?key=' + encodeURIComponent(key.id),
          usageSchema,
        ),
      );
    });
  }
  function saveSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const parsed = settingsSchema.safeParse(
      Object.fromEntries(
        [...form.entries()].map(([name, value]) => [name, Number(value)]),
      ),
    );
    if (!parsed.success) {
      setError(parsed.error.issues.map((issue) => issue.message).join('. '));
      return;
    }
    if (
      !window.confirm(
        'Apply deployment limits? These limits affect every credential. Changing the billing day changes which monthly cycle is enforced.',
      )
    )
      return;
    void run(async () => {
      await request(token, 'settings', settingsSchema, 'PUT', parsed.data);
      await refresh();
    });
  }
  if (!token)
    return (
      <main className="login-shell">
        <div className="brand">
          <span className="mark" aria-hidden="true">
            R
          </span>
          <span>
            RPC Scope<small>Self-hosted Helius access management</small>
          </span>
        </div>
        <section className="panel stack">
          <div>
            <p className="eyebrow">Administrator access</p>
            <h1>Connect to your gateway</h1>
            <p>
              Manage scoped credentials, credit budgets, and usage in your
              Cloudflare account.
            </p>
          </div>
          <form onSubmit={login} className="stack">
            <label>
              Administrator token
              <input
                autoFocus
                autoComplete="off"
                type="password"
                required
                minLength={32}
                maxLength={505}
                value={draftToken}
                onChange={(event) => setDraftToken(event.target.value)}
                spellCheck={false}
              />
            </label>
            <button disabled={busy} type="submit">
              {busy ? 'Connecting…' : 'Sign in'}
            </button>
          </form>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <p className="muted">
            Your token stays in this tab's memory. Reloading or signing out
            clears the session.
          </p>
        </section>
        <section className="panel stack">
          <h2>First deployment</h2>
          <p>
            Provision both secrets through your local terminal or Cloudflare's
            encrypted Worker Secrets. There is no public bootstrap endpoint.
          </p>
          <pre>
            <code>
              pnpm exec wrangler secret put ADMIN_TOKEN --config wrangler.json
              {'\n'}pnpm exec wrangler secret put HELIUS_API_KEY --config
              wrangler.json
            </code>
          </pre>
          <p className="muted">
            Use a cryptographically random administrator token of at least 32
            characters. Paste secrets into the secure prompt, never into command
            arguments. Configure deployment limits in Settings after signing in.
          </p>
        </section>
      </main>
    );
  const heading =
    page.kind === 'edit'
      ? 'Edit credential'
      : page.kind === 'usage'
        ? page.key.policy.name
        : page.kind === 'overview'
          ? 'Overview'
          : page.kind === 'keys'
            ? 'API credentials'
            : page.kind === 'create'
              ? 'Create credential'
              : page.kind === 'audit'
                ? 'Audit logs'
                : 'Settings';
  return (
    <div className="app-shell">
      <header className="topbar">
        <a
          className="brand"
          href="#"
          onClick={(event) => {
            event.preventDefault();
            navigate({ kind: 'overview' });
          }}
        >
          <span className="mark" aria-hidden="true">
            R
          </span>
          <span>
            RPC Scope<small>Your account. Your credentials.</small>
          </span>
        </a>
        <div className="actions">
          <span className="badge">Self-hosted</span>
          <button className="secondary" disabled={busy} onClick={logout}>
            Sign out
          </button>
        </div>
      </header>
      <div className="workspace">
        <nav aria-label="Main navigation">
          {(['overview', 'keys', 'audit', 'settings'] as const).map((kind) => (
            <button
              key={kind}
              disabled={busy}
              className={
                page.kind === kind ||
                (kind === 'keys' &&
                  ['create', 'edit', 'usage'].includes(page.kind))
                  ? 'nav-active'
                  : ''
              }
              onClick={() => navigate({ kind })}
            >
              {kind === 'keys'
                ? 'API credentials'
                : kind === 'audit'
                  ? 'Audit logs'
                  : kind[0].toUpperCase() + kind.slice(1)}
            </button>
          ))}
          <p>
            HTTP JSON-RPC and DAS
            <br />
            Mainnet + devnet
          </p>
        </nav>
        <main className="content">
          <div className="page-heading">
            <div>
              <p className="eyebrow">
                {page.kind === 'usage' ? 'Credential usage' : 'Helius gateway'}
              </p>
              <h1>{heading}</h1>
            </div>
            <div className="actions">
              {page.kind === 'keys' && (
                <button
                  disabled={busy}
                  onClick={() => navigate({ kind: 'create' })}
                >
                  Create credential
                </button>
              )}
              <button
                className="secondary"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await refresh();
                    if (page.kind === 'usage')
                      setKeyUsage(
                        await request(
                          token,
                          'usage?key=' + encodeURIComponent(page.key.id),
                          usageSchema,
                        ),
                      );
                  })
                }
              >
                {busy ? 'Loading…' : 'Refresh'}
              </button>
            </div>
          </div>
          {error && (
            <div role="alert" className="error">
              {error}
            </div>
          )}
          {!upstream && (
            <div className="notice">
              The Helius upstream secret is not configured. Set{' '}
              <code>HELIUS_API_KEY</code> with Wrangler or Cloudflare Worker
              Secrets before sending RPC requests.
            </div>
          )}
          {page.kind === 'overview' && usage && (
            <UsageView usage={usage} keys={keys} />
          )}
          {page.kind === 'keys' && (
            <section className="panel">
              <p className="muted">
                Secrets are displayed only when created or rotated. Revoking or
                rotating affects new admissions immediately.
              </p>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Credential</th>
                      <th>Status</th>
                      <th>Limits</th>
                      <th>Activity</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {keys.map((key) => (
                      <tr key={key.id}>
                        <td>
                          <strong>{key.policy.name}</strong>
                          {key.policy.description && (
                            <small>{key.policy.description}</small>
                          )}
                          <code className="subtle-id">{key.id}</code>
                        </td>
                        <td>
                          <span
                            className={
                              'badge ' +
                              (key.status === 'revoked'
                                ? 'revoked'
                                : key.policy.expiresAt &&
                                    Date.parse(key.policy.expiresAt) <=
                                      Date.now()
                                  ? 'expired'
                                  : 'active')
                            }
                          >
                            {key.status === 'revoked'
                              ? 'Revoked'
                              : key.policy.expiresAt &&
                                  Date.parse(key.policy.expiresAt) <= Date.now()
                                ? 'Expired'
                                : 'Active'}
                          </span>
                          <small>
                            Expires{' '}
                            {key.policy.expiresAt
                              ? date(key.policy.expiresAt)
                              : 'never'}
                          </small>
                        </td>
                        <td>
                          {key.policy.rps} requests/s
                          <small>
                            Daily{' '}
                            {key.policy.dailyCredits?.toLocaleString() ??
                              'not set'}
                            <br />
                            Monthly{' '}
                            {key.policy.monthlyCredits?.toLocaleString() ??
                              'not set'}
                            <br />
                            {key.policy.methods.length} allowed methods
                          </small>
                        </td>
                        <td>
                          <small>
                            Created {date(key.createdAt)}
                            <br />
                            Last used {date(key.lastUsedAt)}
                          </small>
                        </td>
                        <td>
                          <div className="row-actions">
                            <button
                              className="secondary"
                              disabled={busy}
                              onClick={() => openUsage(key)}
                            >
                              Usage
                            </button>
                            <button
                              className="secondary"
                              disabled={busy || key.status === 'revoked'}
                              onClick={() => navigate({ kind: 'edit', key })}
                            >
                              Edit
                            </button>
                            <button
                              className="secondary"
                              disabled={busy || key.status === 'revoked'}
                              onClick={() => rotate(key)}
                            >
                              Rotate
                            </button>
                            <button
                              className="danger"
                              disabled={busy || key.status === 'revoked'}
                              onClick={() => revoke(key)}
                            >
                              Revoke
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                    {!keys.length && (
                      <tr>
                        <td colSpan={5}>
                          No credentials yet. Create a credential to share a
                          scoped RPC URL.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          )}
          {(page.kind === 'create' || page.kind === 'edit') && catalog && (
            <PolicyForm
              key={page.kind === 'edit' ? page.key.id : 'new'}
              initial={page.kind === 'edit' ? page.key.policy : undefined}
              catalog={catalog}
              busy={busy}
              save={savePolicy}
              cancel={() => navigate({ kind: 'keys' })}
            />
          )}
          {page.kind === 'usage' && (
            <div className="stack">
              <section className="panel">
                <p>
                  {page.key.policy.description ||
                    'Per-credential gateway usage and estimated credits.'}
                </p>
                <p className="muted">
                  <code>{page.key.id}</code> · {page.key.policy.rps} requests/s
                  · {page.key.policy.methods.length} allowed methods
                </p>
                <details>
                  <summary>Allowed RPC methods</summary>
                  <p className="method-summary">
                    {page.key.policy.methods.map((method) => (
                      <code key={method}>{method}</code>
                    ))}
                  </p>
                </details>
              </section>
              {keyUsage ? (
                <UsageView usage={keyUsage} keys={keys} keyId={page.key.id} />
              ) : (
                <p role="status">
                  {busy
                    ? 'Loading credential usage…'
                    : 'Usage could not be loaded. Refresh to try again.'}
                </p>
              )}
            </div>
          )}
          {page.kind === 'audit' && (
            <section className="panel">
              <p className="muted">
                The latest 200 administrative actions. No raw secrets or RPC
                payloads are recorded.
              </p>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Time</th>
                      <th>Action</th>
                      <th>Target</th>
                    </tr>
                  </thead>
                  <tbody>
                    {audits.map((entry) => (
                      <tr key={entry.id}>
                        <td>{date(entry.at)}</td>
                        <td>
                          <code>{entry.action}</code>
                        </td>
                        <td>
                          {keys.find((key) => key.id === entry.target)?.policy
                            .name ?? entry.target}
                        </td>
                      </tr>
                    ))}
                    {!audits.length && (
                      <tr>
                        <td colSpan={3}>No administrative actions recorded.</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          )}
          {page.kind === 'settings' && settings && (
            <div className="stack">
              <form
                key={JSON.stringify(settings)}
                className="panel stack"
                onSubmit={saveSettings}
              >
                <h2>Deployment limits</h2>
                <p className="muted">
                  Limits are shared by every credential across mainnet and
                  devnet. Use values at or below your Helius plan's rate limits.
                </p>
                <div className="form-grid">
                  {(
                    [
                      [
                        'dailyCredits',
                        'Daily estimated credit budget',
                        1_000_000_000_000,
                      ],
                      [
                        'monthlyCredits',
                        'Monthly estimated credit budget',
                        1_000_000_000_000,
                      ],
                      ['rps', 'All gateway requests per second', 1000],
                      ['rpcRps', 'Provider RPC requests per second', 1000],
                      ['dasRps', 'Provider DAS requests per second', 1000],
                      ['sendRps', 'sendTransaction requests per second', 1000],
                      [
                        'programRps',
                        'getProgramAccounts requests per second',
                        1000,
                      ],
                      [
                        'billingDay',
                        'Monthly billing cycle start day (UTC)',
                        28,
                      ],
                    ] as const
                  ).map(([name, label, max]) => (
                    <label key={name}>
                      {label}
                      <input
                        type="number"
                        name={name}
                        min={1}
                        max={max}
                        step={1}
                        required
                        defaultValue={settings[name]}
                      />
                    </label>
                  ))}
                </div>
                <p className="muted">
                  Billing days 1–28 work in every month. Changing the billing
                  day changes the monthly counter selected for enforcement.
                </p>
                <div>
                  <button type="submit" disabled={busy}>
                    {busy ? 'Saving…' : 'Save deployment limits'}
                  </button>
                </div>
              </form>
              <section className="panel stack">
                <h2>Upstream credentials</h2>
                <p>
                  Status{' '}
                  <span
                    className={'badge ' + (upstream ? 'active' : 'expired')}
                  >
                    {upstream ? 'Configured' : 'Missing'}
                  </span>
                </p>
                <p>
                  Rotate your upstream credential through Worker Secrets.
                  Existing RPC Scope credentials continue to work.
                </p>
                <pre>
                  <code>
                    pnpm exec wrangler secret put HELIUS_API_KEY --config
                    wrangler.json
                  </code>
                </pre>
                <p className="muted">
                  The Helius API key is never read back by this dashboard.
                  Rotate the administrator token with the same command using{' '}
                  <code>ADMIN_TOKEN</code>, then sign in again.
                </p>
              </section>
            </div>
          )}
        </main>
      </div>
      {issued && (
        <dialog
          ref={dialog}
          className="modal panel stack"
          aria-labelledby="issued-title"
          onCancel={() => {
            setIssued(null);
            setCopied('');
          }}
        >
          <h2 id="issued-title">Save {issued.key.policy.name}'s credential</h2>
          <p>
            This secret is shown once. Store it in your password manager or
            application secret store before closing.
          </p>
          {[
            ['Credential', issued.secret],
            ['Mainnet RPC URL', `${location.origin}/?api-key=${issued.secret}`],
            [
              'Devnet RPC URL',
              `${location.origin}/devnet?api-key=${issued.secret}`,
            ],
          ].map(([label, value]) => (
            <label key={label}>
              {label}
              <textarea
                aria-label={label}
                readOnly
                value={value}
                rows={2}
                spellCheck={false}
                onFocus={(event) => event.target.select()}
              />
            </label>
          ))}
          <div className="actions">
            <button
              type="button"
              onClick={() => {
                if (!navigator.clipboard) {
                  setCopied(
                    'Clipboard unavailable. Select and copy the credential above.',
                  );
                  return;
                }
                void navigator.clipboard
                  .writeText(issued.secret)
                  .then(() => setCopied('Credential copied.'))
                  .catch(() =>
                    setCopied(
                      'Clipboard unavailable. Select and copy the credential above.',
                    ),
                  );
              }}
            >
              Copy credential
            </button>
            <button
              className="secondary"
              type="button"
              autoFocus
              onClick={() => {
                setIssued(null);
                setCopied('');
              }}
            >
              I saved it · close
            </button>
          </div>
          <p role="status" className="muted">
            {copied ||
              'Treat RPC URLs as passwords. Do not place them in public issues or analytics.'}
          </p>
        </dialog>
      )}
    </div>
  );
}
const root = document.getElementById('root');
if (!root) throw new Error('Missing dashboard root');
createRoot(root).render(<App />);
