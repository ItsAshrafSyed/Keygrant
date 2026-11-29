import { useState, type FormEvent } from 'react';
import { policySchema, type Policy } from '../../../packages/core/src/index';
import type { Catalog } from './api';

const roleNames: Record<string, string> = {
  'read-only': 'Read-only',
  'read-submit': 'Read + transaction submission',
  'das-nft': 'DAS / NFT',
  indexer: 'Indexer',
  'ai-agent': 'AI agent',
  custom: 'Custom',
};
export function PolicyForm({
  initial,
  catalog,
  busy,
  save,
  cancel,
}: {
  initial?: Policy;
  catalog: Catalog;
  busy: boolean;
  save: (policy: Policy) => Promise<void>;
  cancel: () => void;
}) {
  const [methods, setMethods] = useState(
    initial?.methods ?? catalog.roles['read-only'] ?? [],
  );
  const [role, setRole] = useState(initial ? 'custom' : 'read-only');
  const [error, setError] = useState('');
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const expires = String(form.get('expiresAt') ?? '');
    const result = policySchema.safeParse({
      name: form.get('name'),
      description: form.get('description'),
      methods,
      rps: Number(form.get('rps')),
      dailyCredits: form.get('dailyCredits')
        ? Number(form.get('dailyCredits'))
        : null,
      monthlyCredits: form.get('monthlyCredits')
        ? Number(form.get('monthlyCredits'))
        : null,
      expiresAt: expires ? new Date(expires).toISOString() : null,
    });
    if (!result.success) {
      setError(result.error.issues.map((issue) => issue.message).join('. '));
      return;
    }
    setError('');
    void save(result.data);
  }
  return (
    <form onSubmit={submit} className="panel stack">
      <div className="form-grid">
        <label>
          Name
          <input
            name="name"
            required
            maxLength={80}
            defaultValue={initial?.name}
            placeholder="frontend-dev"
            autoComplete="off"
          />
        </label>
        <label>
          Role template
          <select
            aria-label="Role template"
            value={role}
            onChange={(event) => {
              const value = event.target.value;
              setRole(value);
              setMethods(catalog.roles[value] ?? []);
            }}
          >
            {Object.keys(catalog.roles).map((value) => (
              <option key={value} value={value}>
                {roleNames[value] ?? value}
              </option>
            ))}
          </select>
        </label>
        <label className="wide">
          Description
          <textarea
            aria-label="Description"
            name="description"
            maxLength={500}
            defaultValue={initial?.description}
            rows={2}
          />
        </label>
        <label>
          Requests per second
          <input
            name="rps"
            type="number"
            required
            min={1}
            max={1000}
            step={1}
            defaultValue={initial?.rps ?? 10}
          />
        </label>
        <label>
          Expires at (optional, your local time)
          <input
            name="expiresAt"
            type="datetime-local"
            defaultValue={
              initial?.expiresAt
                ? new Date(
                    Date.parse(initial.expiresAt) -
                      new Date(initial.expiresAt).getTimezoneOffset() * 60_000,
                  )
                    .toISOString()
                    .slice(0, 16)
                : ''
            }
          />
        </label>
        <label>
          Daily estimated credit budget
          <input
            name="dailyCredits"
            type="number"
            min={1}
            max={1_000_000_000_000}
            step={1}
            defaultValue={initial?.dailyCredits ?? ''}
            placeholder="Optional"
          />
        </label>
        <label>
          Monthly estimated credit budget
          <input
            name="monthlyCredits"
            type="number"
            min={1}
            max={1_000_000_000_000}
            step={1}
            defaultValue={initial?.monthlyCredits ?? (initial ? '' : 250000)}
          />
        </label>
      </div>
      <p className="muted">
        Set a daily or monthly budget, or both. Budgets cover both networks. The
        deployment limits also apply.
      </p>
      <fieldset>
        <legend>Allowed methods · {methods.length} selected</legend>
        <p className="muted">
          Choose a template, then customize its methods. Every method not
          selected is denied.
        </p>
        <div className="method-grid">
          {Object.entries(catalog.methods)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([method, price]) => (
              <label key={method} className="check">
                <input
                  type="checkbox"
                  checked={methods.includes(method)}
                  onChange={(event) => {
                    setRole('custom');
                    setMethods((current) =>
                      event.target.checked
                        ? [...current, method]
                        : current.filter((value) => value !== method),
                    );
                  }}
                />
                <span>
                  <code>{method}</code>
                  <small>
                    {price.credits}{' '}
                    {method === 'getTransactionsForAddress'
                      ? 'maximum reserved credits'
                      : 'estimated credits'}
                  </small>
                </span>
              </label>
            ))}
        </div>
      </fieldset>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div className="actions">
        <button type="submit" disabled={busy}>
          {busy ? 'Saving…' : initial ? 'Save policy' : 'Create credential'}
        </button>
        <button
          type="button"
          className="secondary"
          onClick={cancel}
          disabled={busy}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
