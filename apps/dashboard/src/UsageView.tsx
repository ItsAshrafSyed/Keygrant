import type { Credential } from '../../../packages/core/src/index';
import type { Usage } from './api';
const number = (value: number | null) =>
  value === null ? 'No key limit' : value.toLocaleString();
export function UsageView({
  usage,
  keys,
  keyId,
}: {
  usage: Usage;
  keys: Credential[];
  keyId?: string;
}) {
  const methods = new Map<
    string,
    { requests: number; credits: number; blocked: number }
  >();
  const credentials = new Map<
    string,
    { requests: number; credits: number; blocked: number }
  >();
  for (const row of usage.breakdown) {
    for (const [map, name] of [
      [methods, row.method],
      [credentials, row.keyId],
    ] as const) {
      const value = map.get(name) ?? { requests: 0, credits: 0, blocked: 0 };
      value.requests += row.requests;
      value.credits += row.credits;
      value.blocked += row.blocked;
      map.set(name, value);
    }
  }
  const keyName = (id: string) =>
    keys.find((key) => key.id === id)?.policy.name ??
    (id || 'Unauthenticated / gateway');
  const finished = usage.totals.success + usage.totals.failed;
  return (
    <div className="stack">
      <div className="metrics">
        <article>
          <span>Monthly credit budget</span>
          <strong>{number(usage.monthlyBudget)}</strong>
          <small>Cycle started {usage.periods.month} UTC</small>
        </article>
        <article>
          <span>Monthly estimated credits</span>
          <strong>{number(usage.monthlyUsed)}</strong>
          <small>{number(usage.monthlyRemaining)} remaining</small>
        </article>
        <article>
          <span>Daily estimated credits</span>
          <strong>{number(usage.dailyUsed)}</strong>
          <small>
            {number(usage.dailyRemaining)} of {number(usage.dailyBudget)}{' '}
            remaining
          </small>
        </article>
        {!keyId && (
          <article>
            <span>Active credentials</span>
            <strong>{usage.activeCredentials}</strong>
            <small>Excludes expired credentials</small>
          </article>
        )}
        <article>
          <span>Total requests</span>
          <strong>{number(usage.totals.requests)}</strong>
          <small>{number(usage.totals.blocked)} blocked</small>
        </article>
        <article>
          <span>Completed requests</span>
          <strong>{number(usage.totals.success)}</strong>
          <small>{number(usage.totals.failed)} failed</small>
        </article>
        <article>
          <span>Average gateway latency</span>
          <strong>
            {finished ? (usage.totals.gatewayMs / finished).toFixed(1) : '0'} ms
          </strong>
          <small>
            Upstream{' '}
            {finished ? (usage.totals.upstreamMs / finished).toFixed(1) : '0'}{' '}
            ms
          </small>
        </article>
      </div>
      <p className="notice">
        Credit consumption is RPC Scope's estimate, not an authoritative Helius
        bill. Requests made directly to Helius are outside these limits.
        Historical tables show up to 2,000 daily aggregate rows.
      </p>
      <div className="split">
        {!keyId && (
          <section className="panel">
            <h2>Usage by credential</h2>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Credential</th>
                    <th>Requests</th>
                    <th>Credits</th>
                    <th>Blocked</th>
                  </tr>
                </thead>
                <tbody>
                  {[...credentials].map(([id, value]) => (
                    <tr key={id}>
                      <td>{keyName(id)}</td>
                      <td>{number(value.requests)}</td>
                      <td>{number(value.credits)}</td>
                      <td>{number(value.blocked)}</td>
                    </tr>
                  ))}
                  {!credentials.size && (
                    <tr>
                      <td colSpan={4}>No requests recorded.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}
        <section className="panel">
          <h2>Usage by RPC method</h2>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Method</th>
                  <th>Requests</th>
                  <th>Credits</th>
                  <th>Blocked</th>
                </tr>
              </thead>
              <tbody>
                {[...methods].map(([method, value]) => (
                  <tr key={method}>
                    <td>
                      <code>{method}</code>
                    </td>
                    <td>{number(value.requests)}</td>
                    <td>{number(value.credits)}</td>
                    <td>{number(value.blocked)}</td>
                  </tr>
                ))}
                {!methods.size && (
                  <tr>
                    <td colSpan={4}>No requests recorded.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
      <section className="panel">
        <h2>Daily usage history</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>UTC day</th>
                {!keyId && <th>Credential</th>}
                <th>Method</th>
                <th>Result / rejection reason</th>
                <th>Requests</th>
                <th>Credits</th>
                <th>Blocked</th>
              </tr>
            </thead>
            <tbody>
              {usage.breakdown.map((row) => (
                <tr
                  key={JSON.stringify([
                    row.day,
                    row.keyId,
                    row.method,
                    row.reason,
                  ])}
                >
                  <td>{row.day}</td>
                  {!keyId && <td>{keyName(row.keyId)}</td>}
                  <td>
                    <code>{row.method}</code>
                  </td>
                  <td>{row.reason.replaceAll('_', ' ')}</td>
                  <td>{number(row.requests)}</td>
                  <td>{number(row.credits)}</td>
                  <td>{number(row.blocked)}</td>
                </tr>
              ))}
              {!usage.breakdown.length && (
                <tr>
                  <td colSpan={keyId ? 6 : 7}>
                    No usage history yet. Send a request with a generated RPC
                    URL.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
      <p className="muted">
        Pricing registry {usage.pricingVersion}. Totals cover the gateway's
        retained history. A JSON-RPC batch counts each method separately.
      </p>
    </div>
  );
}
