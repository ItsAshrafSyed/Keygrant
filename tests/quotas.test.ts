import { expect, it } from 'vitest';
import { store } from './helpers';
import {
  DEFAULT_SETTINGS,
  policySchema,
  type RpcCall,
} from '../packages/core/src/index';
const call: RpcCall = { jsonrpc: '2.0', id: 1, method: 'getBalance' };
function setup(credits = 10) {
  const s = store();
  s.configure({
    ...DEFAULT_SETTINGS,
    rps: 1000,
    rpcRps: 1000,
    dailyCredits: credits,
    monthlyCredits: credits,
  });
  const policy = policySchema.parse({
    name: 'test',
    methods: ['getBalance', 'getTransactionsForAddress'],
    rps: 1000,
    dailyCredits: credits,
    monthlyCredits: credits,
  });
  const key = s.create(policy, 'hash');
  return { s, key };
}
it('cannot overspend global budget across concurrent keys', async () => {
  const { s, key } = setup(7);
  s.create({ ...key.policy, name: 'second' }, 'other');
  const results = await Promise.allSettled(
    Array.from({ length: 30 }, (_, i) =>
      Promise.resolve().then(() => s.admit(i % 2 ? 'hash' : 'other', [call])),
    ),
  );
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(7);
  expect(s.usage().dailyUsed).toBe(7);
  expect(s.usage().monthlyUsed).toBe(7);
  expect(s.usage().totals?.blocked).toBe(23);
});
it('checks key budget even when global has space and rejects whole batch atomically', () => {
  const { s, key } = setup(100);
  s.update(key.id, { ...key.policy, dailyCredits: 2 });
  expect(() =>
    s.admit('hash', [call, { ...call, id: 2 }, { ...call, id: 3 }]),
  ).toThrow('credit_budget_exceeded');
  expect(s.usage().dailyUsed).toBe(0);
  s.admit('hash', [call]);
  s.admit('hash', [call]);
  expect(() => s.admit('hash', [call])).toThrow('credit_budget_exceeded');
});
it('enforces rolling per-key, global and provider categories', () => {
  const { s, key } = setup(100);
  s.configure({ ...s.settings(), rps: 10, rpcRps: 10, sendRps: 1 });
  s.update(key.id, {
    ...key.policy,
    rps: 1,
    methods: ['getBalance', 'sendTransaction'],
  });
  s.admit('hash', [call], 10000);
  expect(() => s.admit('hash', [call], 10999)).toThrow('rate_limit_exceeded');
  s.admit('hash', [call], 11000);
  s.create(
    { ...key.policy, name: 'other', methods: ['sendTransaction'] },
    'other',
  );
  s.admit('other', [{ ...call, method: 'sendTransaction' }], 12000);
  expect(() =>
    s.admit('other', [{ ...call, method: 'sendTransaction' }], 12001),
  ).toThrow('rate_limit_exceeded');
});
it('refunds variable result cost once against original periods', () => {
  const { s } = setup(1000);
  const variable: RpcCall = {
    jsonrpc: '2.0',
    id: 1,
    method: 'getTransactionsForAddress',
    params: ['address', { limit: 1000, transactionDetails: 'full' }],
  };
  const r = s.admit('hash', [variable], Date.parse('2026-01-31T23:59:59Z'));
  s.settle(
    r.id,
    [variable],
    { jsonrpc: '2.0', id: 1, result: { data: Array(250).fill({}) } },
    20,
    10,
    true,
  );
  s.settle(
    r.id,
    [variable],
    { jsonrpc: '2.0', id: 1, error: { code: -1 } },
    20,
    10,
    true,
  );
  expect(s.used('global', 'month:2026-01-01')).toBe(30);
  expect(s.used('global', 'day:2026-01-31')).toBe(30);
});
it('retains reservations on unknown outcomes, refunds documented variable failures only', () => {
  const { s } = setup(1000);
  const variable: RpcCall = {
    jsonrpc: '2.0',
    id: 1,
    method: 'getTransactionsForAddress',
    params: ['address'],
  };
  const r = s.admit('hash', [variable]);
  s.settle(r.id, [variable], null, 0, 0, false);
  expect(s.usage().dailyUsed).toBe(100);
  const next = s.admit('hash', [variable]);
  s.settle(
    next.id,
    [variable],
    { jsonrpc: '2.0', id: 1, error: { code: -32000 } },
    1,
    1,
    true,
  );
  expect(s.usage().dailyUsed).toBe(100);
  const fixed = s.admit('hash', [call]);
  s.settle(
    fixed.id,
    [call],
    { jsonrpc: '2.0', id: 1, error: { code: -1 } },
    1,
    1,
    true,
  );
  expect(s.usage().dailyUsed).toBe(101);
});
it('rotation and revocation take effect at the admission boundary', () => {
  const { s, key } = setup();
  const r = s.admit('hash', [call]);
  s.rotate(key.id, 'newhash');
  expect(() => s.admit('hash', [call])).toThrow('invalid_credential');
  s.revoke(key.id);
  expect(() => s.admit('newhash', [call])).toThrow('key_revoked');
  s.settle(r.id, [call], { jsonrpc: '2.0', id: 1, result: 1 }, 1, 1, true);
  expect(s.usage(key.id).totals?.success).toBe(1);
});
it('keeps day and month counters separate on the billing day', () => {
  const { s } = setup(100);
  s.admit('hash', [call], Date.parse('2026-12-01T00:00:00Z'));
  expect(s.used('global', 'day:2026-12-01')).toBe(1);
  expect(s.used('global', 'month:2026-12-01')).toBe(1);
});
it('does not store payloads, unknown method strings, or credentials in analytics', () => {
  const { s } = setup(100);
  const sensitive = 'private-transaction-bytes';
  expect(() =>
    s.admit('hash', [
      { jsonrpc: '2.0', method: sensitive, params: [sensitive] },
    ]),
  ).toThrow('unsupported_method');
  const data = JSON.stringify(s.usage());
  expect(data).not.toContain(sensitive);
  expect(data).not.toContain('hash');
  expect(data).toContain('unknown');
});
it('keeps hard quotas available despite an asynchronous D1 export backlog', () => {
  const { s } = setup(100);
  for (let i = 0; i < 10001; i++)
    s.sql.exec('INSERT INTO outbox VALUES(?,?,?)', 'event' + i, 'audit', '{}');
  expect(() => s.admit('hash', [call])).not.toThrow();
  expect(s.usage().dailyUsed).toBe(1);
});
it('does not apply an unrelated provider category cap to a read request', () => {
  const { s, key } = setup(100);
  s.configure({ ...s.settings(), sendRps: 2 });
  s.update(key.id, {
    ...key.policy,
    methods: ['getBalance', 'sendTransaction'],
  });
  s.admit(
    'hash',
    [
      { ...call, id: 1, method: 'sendTransaction' },
      { ...call, id: 2, method: 'sendTransaction' },
    ],
    10000,
  );
  s.configure({ ...s.settings(), sendRps: 1 });
  expect(() => s.admit('hash', [call], 10001)).not.toThrow();
});
