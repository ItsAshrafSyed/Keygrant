import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { store } from './helpers';
import {
  DEFAULT_SETTINGS,
  periods,
  policySchema,
  type RpcCall,
} from '../packages/core/src/index';
const call: RpcCall = { jsonrpc: '2.0', id: 1, method: 'getBalance' };
const now = Date.parse('2026-11-29T12:00:00Z');
function setup(db = new DatabaseSync(':memory:'), credits = 100) {
  const s = store(db);
  s.configure({
    ...DEFAULT_SETTINGS,
    rps: 1000,
    rpcRps: 1000,
    dailyCredits: 1000,
    monthlyCredits: 1000,
  });
  const policy = policySchema.parse({
    name: 'cached',
    methods: ['getBalance', 'getTransactionsForAddress'],
    rps: 1000,
    dailyCredits: credits,
    monthlyCredits: credits,
  });
  return { s, key: s.create(policy, 'hash'), db };
}
it('restores credit balances and live rolling windows after a cold restart', () => {
  const { s, key, db } = setup(undefined, 2);
  s.update(key.id, { ...key.policy, rps: 1 });
  s.admit('hash', [call], now);
  const restarted = store(db);
  expect(() => restarted.admit('hash', [call], now + 999)).toThrow(
    'rate_limit_exceeded',
  );
  restarted.admit('hash', [call], now + 1000);
  expect(() => store(db).admit('hash', [call], now + 2000)).toThrow(
    'credit_budget_exceeded',
  );
  expect(restarted.used(key.id, 'day:2026-11-29')).toBe(2);
});
it('lazily migrates a previously unused key without resetting or double-counting legacy balances', () => {
  const { s, key } = setup(undefined, 10);
  const other = s.create({ ...key.policy, name: 'other' }, 'other');
  const p = periods(now, 1);
  for (const [scope, credits] of [
    ['global', 14],
    [key.id, 6],
    [other.id, 8],
  ] as const)
    for (const period of ['day:' + p.day, 'month:' + p.month])
      s.sql.exec('INSERT INTO counters VALUES(?,?,?)', scope, period, credits);
  s.admit('hash', [call], now);
  s.admit('other', [call, { ...call, id: 2 }], now);
  expect(s.used('global', 'day:' + p.day)).toBe(17);
  expect(s.used(key.id, 'day:' + p.day)).toBe(7);
  expect(s.used(other.id, 'day:' + p.day)).toBe(10);
  expect(() => s.admit('other', [call], now)).toThrow('credit_budget_exceeded');
});
it('preserves legacy rate state when another scope has already migrated', () => {
  const { s, key } = setup();
  const other = s.create({ ...key.policy, name: 'other', rps: 1 }, 'other');
  s.sql.exec('INSERT INTO rates VALUES(?,?,?)', other.id, now - 1, 1);
  s.admit('hash', [call], now);
  expect(() => s.admit('other', [call], now)).toThrow('rate_limit_exceeded');
  s.admit('other', [call], now + 1000);
});
it('reconciles a legacy pending reservation into migrated quota rows exactly once', () => {
  const { s, key } = setup(undefined, 1000);
  const p = periods(now, 1);
  for (const scope of ['global', key.id])
    for (const period of ['day:' + p.day, 'month:' + p.month])
      s.sql.exec('INSERT INTO counters VALUES(?,?,?)', scope, period, 100);
  s.sql.exec(
    'INSERT INTO reservations VALUES(?,?,?)',
    'legacy',
    now,
    JSON.stringify({
      keyId: key.id,
      periods: p,
      costs: [100],
      methods: ['getTransactionsForAddress'],
    }),
  );
  s.admit('hash', [call], now);
  const variable: RpcCall = {
    jsonrpc: '2.0',
    id: 1,
    method: 'getTransactionsForAddress',
    params: ['address', { transactionDetails: 'full', limit: 1000 }],
  };
  for (let i = 0; i < 2; i++)
    s.settle(
      'legacy',
      [variable],
      { jsonrpc: '2.0', id: 1, result: { data: Array(250).fill({}) } },
      1,
      1,
      true,
    );
  expect(s.used('global', 'day:' + p.day)).toBe(31);
  expect(s.used(key.id, 'month:' + p.month)).toBe(31);
});
it('rolls back both quota rows after a later SQL write fails', () => {
  const { s, key } = setup();
  s.admit('hash', [call], now);
  const original = s.sql;
  s.sql = {
    exec(query, ...args) {
      if (query.startsWith('INSERT INTO reservations'))
        throw new Error('simulated storage failure');
      return original.exec(query, ...args);
    },
  };
  expect(() => s.admit('hash', [call], now + 1)).toThrow(
    'simulated storage failure',
  );
  s.sql = original;
  expect(s.used('global', 'day:2026-11-29')).toBe(1);
  expect(s.used(key.id, 'day:2026-11-29')).toBe(1);
  s.admit('hash', [call], now + 2);
  expect(s.used('global', 'day:2026-11-29')).toBe(2);
});
it('invalidates warm policies on updates rotation and revoke and checks expiry on every cache hit', () => {
  const { s, key } = setup();
  s.authenticate('hash', now).policy.methods.push('sendTransaction');
  expect(s.authenticate('hash', now).policy.methods).not.toContain(
    'sendTransaction',
  );
  s.update(key.id, {
    ...key.policy,
    methods: ['getBalance'],
    expiresAt: new Date(now + 100).toISOString(),
  });
  expect(s.authenticate('hash', now).policy.methods).toEqual(['getBalance']);
  expect(() => s.authenticate('hash', now + 100)).toThrow('key_expired');
  s.rotate(key.id, 'next');
  expect(() => s.authenticate('hash', now)).toThrow('invalid_credential');
  s.authenticate('next', now);
  s.revoke(key.id);
  expect(() => s.authenticate('next', now)).toThrow('key_revoked');
});
it('does not retain cached settings or policy changes from a rolled-back administration transaction', () => {
  const { s, key } = setup();
  s.authenticate('hash', now);
  const settings = s.settings(),
    original = s.sql;
  s.sql = {
    exec(query, ...args) {
      if (query.startsWith('INSERT INTO outbox VALUES'))
        throw new Error('export failure');
      return original.exec(query, ...args);
    },
  };
  expect(() =>
    s.update(key.id, { ...key.policy, methods: ['sendTransaction'] }),
  ).toThrow('export failure');
  expect(() => s.configure({ ...settings, rps: 1 })).toThrow('export failure');
  s.sql = original;
  expect(s.authenticate('hash', now).policy.methods).toEqual(
    key.policy.methods,
  );
  expect(s.settings()).toEqual(settings);
});
it('coalesces exports and prevents stale acknowledgements from deleting newer usage or metadata', () => {
  const { s } = setup();
  const first = s.admit('hash', [call], now);
  s.settle(first.id, [call], { jsonrpc: '2.0', id: 1, result: 1 }, 1, 1, true);
  const before = s.projectionSnapshots();
  const second = s.admit('hash', [call], now + 1);
  s.settle(second.id, [call], { jsonrpc: '2.0', id: 1, result: 1 }, 1, 1, true);
  s.atomic(() => before.forEach((row) => s.acknowledgeProjection(row)));
  const after = s.projectionSnapshots();
  expect(after.map((r) => r.kind).sort()).toEqual(['credential', 'usage']);
  expect(
    JSON.parse(after.find((row) => row.kind === 'usage')?.data ?? 'null'),
  ).toMatchObject({ requests: 2, credits: 2, success: 2 });
  expect(
    JSON.parse(after.find((row) => row.kind === 'credential')?.data ?? 'null'),
  ).toMatchObject({ lastUsedAt: new Date(now + 1).toISOString() });
  s.atomic(() => after.forEach((row) => s.acknowledgeProjection(row)));
  expect(s.projectionSnapshots()).toEqual([]);
});
it('persists repeated-method batch analytics as one aggregate while preserving per-call counts', () => {
  const { s } = setup();
  const calls = Array.from({ length: 10 }, (_, id) => ({ ...call, id }));
  const reservation = s.admit('hash', calls, now);
  s.settle(
    reservation.id,
    calls,
    calls.map((c) => ({ jsonrpc: '2.0', id: c.id, result: 1 })),
    10,
    5,
    true,
  );
  const metrics = s.usage();
  expect(metrics.totals).toMatchObject({
    requests: 10,
    estimatedCredits: 10,
    success: 10,
  });
  expect(metrics.breakdown).toHaveLength(1);
  expect(
    s.projectionSnapshots().filter((row) => row.kind === 'usage'),
  ).toHaveLength(1);
});
it('prunes old quota periods only after stale reservations are retired, retaining current limits and legacy migration inputs', () => {
  const { s, key } = setup();
  s.admit('hash', [call], now);
  const row = s.one('SELECT data FROM quota_state WHERE scope=?', 'global');
  const state = JSON.parse(String(row?.data));
  state.credits['day:2020-01-01'] = 100;
  s.sql.exec(
    'UPDATE quota_state SET data=? WHERE scope=?',
    JSON.stringify(state),
    'global',
  );
  s.sql.exec(
    'INSERT INTO counters VALUES(?,?,?)',
    'unmigrated',
    'day:2020-01-01',
    77,
  );
  s.sql.exec(
    'INSERT INTO reservations VALUES(?,?,?)',
    'stale',
    now - 2 * 86400000,
    JSON.stringify({
      keyId: key.id,
      periods: { day: '2020-01-01', month: '2020-01-01' },
      costs: [1],
      methods: ['getBalance'],
    }),
  );
  s.maintain(now);
  expect(
    s.one('SELECT id FROM reservations WHERE id=?', 'stale'),
  ).toBeUndefined();
  expect(s.used('global', 'day:2020-01-01')).toBe(0);
  expect(s.used('global', 'day:2026-11-29')).toBe(1);
  expect(
    s.one('SELECT credits FROM counters WHERE scope=?', 'unmigrated')?.credits,
  ).toBe(77);
});
it('keeps pending analytics outside the retention cutoff until they have been exported', () => {
  const { s } = setup();
  const r = s.admit('hash', [call], Date.parse('2026-01-01T00:00:00Z'));
  s.settle(r.id, [call], { jsonrpc: '2.0', id: 1, result: 1 }, 1, 1, true);
  s.maintain(now);
  expect(
    s.one('SELECT requests FROM usage WHERE day=?', '2026-01-01')?.requests,
  ).toBe(1);
  const snapshots = s.projectionSnapshots();
  s.atomic(() =>
    snapshots.forEach((snapshot) => s.acknowledgeProjection(snapshot)),
  );
  s.maintain(now);
  expect(
    s.one('SELECT requests FROM usage WHERE day=?', '2026-01-01'),
  ).toBeUndefined();
});

it('does not let changing hot markers starve later audit exports', () => {
  const { s, key } = setup(undefined, 1000);
  const keys = [
    key,
    ...Array.from({ length: 49 }, (_, i) =>
      s.create({ ...key.policy, name: `key${i}` }, `hash${i}`),
    ),
  ];
  const hashes = ['hash', ...Array.from({ length: 49 }, (_, i) => `hash${i}`)];
  const requestAll = (time: number) =>
    hashes.forEach((hash) => {
      const r = s.admit(hash, [call], time);
      s.settle(r.id, [call], { jsonrpc: '2.0', id: 1, result: 1 }, 1, 1, true);
    });
  s.projectionSnapshots(1000).forEach((row) => s.acknowledgeProjection(row));
  requestAll(now);
  s.update(keys[0].id, { ...keys[0].policy, description: 'later audit' });
  let exportedAudit = false;
  for (let i = 0; i < 3; i++) {
    const snapshots = s.projectionSnapshots();
    exportedAudit ||= snapshots.some((row) => row.kind === 'audit');
    requestAll(now + i + 1);
    s.atomic(() => snapshots.forEach((row) => s.acknowledgeProjection(row)));
  }
  expect(exportedAudit).toBe(true);
});
