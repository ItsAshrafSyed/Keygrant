import { afterAll, beforeAll, expect, it } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { credentialSchema } from '../packages/core/src/index';
import { createRuntime, TEST_SETTINGS, type Runtime } from './runtime-harness';

let runtime: Runtime | undefined;
let persistPath: string;
const issuedSchema = z.object({
  key: credentialSchema,
  secret: z.string().regex(/^scope_[0-9a-f]{64}$/),
});
const call = (method = 'getBalance', id: string | number = 1) => ({
  jsonrpc: '2.0',
  id,
  method,
  params: [],
});
function running(): Runtime {
  if (!runtime) throw new Error('Runtime startup did not complete');
  return runtime;
}
async function createKey(overrides: Record<string, unknown> = {}) {
  const response = await running().api('/api/keys', 'POST', {
    name: 'runtime-' + crypto.randomUUID(),
    methods: ['getBalance', 'getHealth'],
    rps: 1000,
    dailyCredits: 1000,
    ...overrides,
  });
  expect(response.status).toBe(201);
  return issuedSchema.parse(await response.json());
}
async function usage(key?: string) {
  const response = await running().api(
    '/api/usage' + (key ? '?key=' + key : ''),
  );
  expect(response.status).toBe(200);
  return z
    .object({
      dailyUsed: z.number(),
      monthlyUsed: z.number(),
      totals: z.object({
        requests: z.number(),
        success: z.number(),
        failed: z.number(),
        blocked: z.number(),
      }),
    })
    .parse(await response.json());
}
beforeAll(async () => {
  persistPath = await mkdtemp(join(tmpdir(), 'rpc-scope-runtime-'));
  runtime = await createRuntime({ persistPath });
  expect(
    (await runtime.api('/api/settings', 'PUT', TEST_SETTINGS)).status,
  ).toBe(200);
});
afterAll(async () => {
  await runtime?.dispose();
  if (persistPath) await rm(persistPath, { recursive: true, force: true });
});

it('bootstraps only with the separately provisioned admin secret', async () => {
  const r = running();
  expect((await r.api('/api/status', 'GET', undefined, 'wrong')).status).toBe(
    401,
  );
  expect(
    (await r.mf.dispatchFetch('https://scope.test/api/keys?api-key=' + r.admin))
      .status,
  ).toBe(401);
  expect((await r.api('/api/keys', 'OPTIONS')).status).toBe(404);
  expect((await r.api('/v0/transactions', 'POST', {})).status).toBe(404);
  expect(
    (
      await r.mf.dispatchFetch('https://scope.test/', {
        headers: { Upgrade: 'websocket' },
      })
    ).status,
  ).toBe(400);
  const status = await r.api('/api/status');
  expect(await status.json()).toMatchObject({
    ok: true,
    upstreamConfigured: true,
  });
  const crossOrigin = await r.mf.dispatchFetch('https://scope.test/api/keys', {
    headers: {
      Authorization: 'Bearer ' + r.admin,
      Origin: 'https://attacker.invalid',
    },
  });
  expect(crossOrigin.status).toBe(403);
});

it('round trips mainnet/devnet without leaking upstream credentials and rejects entire unauthorized batches', async () => {
  const r = running();
  const { key, secret } = await createKey();
  const start = r.stats.forwarded;
  const response = await r.rpc(secret, call());
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ jsonrpc: '2.0', id: 1, result: 42 });
  expect(
    (await r.rpc(secret, call('getHealth', 'devnet'), 'devnet')).status,
  ).toBe(200);
  expect(r.stats.urls).toContain('https://mainnet.helius-rpc.com/');
  expect(r.stats.urls).toContain('https://devnet.helius-rpc.com/');
  const denied = await r.rpc(secret, [
    call('getBalance', 'safe'),
    call('sendTransaction', 'forbidden'),
  ]);
  expect(denied.status).toBe(403);
  expect(await denied.json()).toMatchObject([
    { id: 'safe' },
    { id: 'forbidden' },
  ]);
  expect(r.stats.forwarded - start).toBe(2);
  expect(
    (await r.api('/api/usage?key=' + key.id, 'GET', undefined, secret)).status,
  ).toBe(401);
  const metrics = await usage(key.id);
  expect(metrics.dailyUsed).toBe(2);
  expect(metrics.totals).toMatchObject({ requests: 4, success: 2, blocked: 2 });
});

it('rejects unsupported methods, credential query overrides, duplicate keys, and oversized bodies before forwarding', async () => {
  const r = running();
  const { secret } = await createKey();
  const before = r.stats.forwarded;
  expect((await r.rpc(secret, call('__proto__'))).status).toBe(403);
  for (const suffix of ['&api-key=override', '&url=http://internal.invalid']) {
    const response = await r.mf.dispatchFetch(
      'https://scope.test/?api-key=' + secret + suffix,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(call()),
      },
    );
    expect(response.status).toBe(401);
  }
  const huge = await r.mf.dispatchFetch('https://scope.test/', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + secret,
      'Content-Type': 'application/json',
    },
    body: 'x'.repeat(1_048_577),
  });
  expect(huge.status).toBe(413);
  expect(r.stats.forwarded).toBe(before);
});

it('enforces per-key rolling rates and credit budgets under concurrent requests', async () => {
  const r = running();
  const limited = await createKey({ rps: 1 });
  const first = await Promise.all(
    Array.from({ length: 10 }, (_, id) =>
      r.rpc(limited.secret, call('getBalance', id)),
    ),
  );
  expect(first.filter((response) => response.status === 200)).toHaveLength(1);
  expect(first.filter((response) => response.status === 429)).toHaveLength(9);
  const budget = await createKey({ dailyCredits: 7 });
  const before = r.stats.forwarded;
  const results = await Promise.all(
    Array.from({ length: 30 }, (_, id) =>
      r.rpc(budget.secret, call('getBalance', id)),
    ),
  );
  expect(results.filter((response) => response.status === 200)).toHaveLength(7);
  expect(results.filter((response) => response.status === 429)).toHaveLength(
    23,
  );
  expect(r.stats.forwarded - before).toBe(7);
  const metrics = await usage(budget.key.id);
  expect(metrics.dailyUsed).toBe(7);
  expect(metrics.totals).toMatchObject({
    requests: 30,
    success: 7,
    blocked: 23,
  });
});

it('retains estimates on HTTP failure and malformed upstream responses without retrying', async () => {
  const r = running();
  const { key, secret } = await createKey();
  const before = r.stats.forwarded;
  try {
    for (const fault of ['http-error', 'malformed'] as const) {
      r.stats.fault = fault;
      const response = await r.rpc(secret, call());
      expect(response.status).toBe(502);
      const text = await response.text();
      expect(text).not.toContain('helius-local-mock-only');
    }
  } finally {
    r.stats.fault = 'healthy';
  }
  expect(r.stats.forwarded - before).toBe(2);
  const metrics = await usage(key.id);
  expect(metrics.dailyUsed).toBe(2);
  expect(metrics.totals.failed).toBe(2);
});

it('blocks decoded upstream credential leaks', async () => {
  const r = running();
  const { secret } = await createKey();
  try {
    r.stats.fault = 'leak';
    const response = await r.rpc(secret, call());
    expect(response.status).toBe(502);
    expect(await response.text()).not.toContain('helius-local-mock-only');
  } finally {
    r.stats.fault = 'healthy';
  }
});

it('keeps uncertain timeout reservations charged and makes one upstream attempt', async () => {
  const r = running();
  const { key, secret } = await createKey();
  const before = r.stats.forwarded;
  try {
    r.stats.fault = 'delay';
    const response = await r.rpc(secret, call());
    expect(response.status).toBe(502);
  } finally {
    r.stats.fault = 'healthy';
  }
  expect(r.stats.forwarded - before).toBe(1);
  expect((await usage(key.id)).dailyUsed).toBe(1);
}, 25000);

it('denies expired keys and invalidates old secrets on rotation and revocation', async () => {
  const r = running();
  const expired = await createKey({ expiresAt: '2020-01-01T00:00:00.000Z' });
  expect((await r.rpc(expired.secret, call())).status).toBe(401);
  const issued = await createKey();
  expect((await r.rpc(issued.secret, call())).status).toBe(200);
  const rotation = await r.api(`/api/keys/${issued.key.id}/rotate`, 'POST');
  expect(rotation.status).toBe(200);
  const next = issuedSchema.parse(await rotation.json());
  expect((await r.rpc(issued.secret, call())).status).toBe(401);
  expect((await r.rpc(next.secret, call())).status).toBe(200);
  expect((await usage(issued.key.id)).dailyUsed).toBe(2);
  expect(
    (await r.api(`/api/keys/${issued.key.id}/revoke`, 'POST')).status,
  ).toBe(200);
  expect((await r.rpc(next.secret, call())).status).toBe(401);
  const list = await (await r.api('/api/keys')).text();
  expect(list).not.toContain(issued.secret);
  expect(list).not.toContain(next.secret);
  expect(list).not.toContain('hash');
});

it('atomically enforces a shared deployment budget across independent keys', async () => {
  const r = running();
  const a = await createKey();
  const b = await createKey();
  const previous = await usage();
  expect(
    (
      await r.api('/api/settings', 'PUT', {
        ...TEST_SETTINGS,
        dailyCredits: previous.dailyUsed + 7,
        monthlyCredits: previous.monthlyUsed + 7,
      })
    ).status,
  ).toBe(200);
  try {
    const before = r.stats.forwarded;
    const results = await Promise.all(
      Array.from({ length: 40 }, (_, id) =>
        r.rpc(id % 2 ? a.secret : b.secret, call('getBalance', id)),
      ),
    );
    expect(results.filter((response) => response.status === 200)).toHaveLength(
      7,
    );
    expect(results.filter((response) => response.status === 429)).toHaveLength(
      33,
    );
    expect(r.stats.forwarded - before).toBe(7);
    expect((await usage()).dailyUsed - previous.dailyUsed).toBe(7);
  } finally {
    expect((await r.api('/api/settings', 'PUT', TEST_SETTINGS)).status).toBe(
      200,
    );
  }
});

it('applies D1 migrations and flushes durable credential, audit and usage projections', async () => {
  const r = running();
  const { key, secret } = await createKey();
  await r.rpc(secret, call());
  const db = await r.mf.getD1Database('DB');
  const migration = await readFile(
    'apps/gateway/migrations/0001_projections.sql',
    'utf8',
  );
  expect((await r.flush()).status).toBe(200);
  const views = await db
    .prepare("SELECT name FROM sqlite_master WHERE type='view'")
    .all<{ name: string }>();
  expect(views.results.map((row) => row.name).sort()).toEqual([
    'aggregated_usage',
    'audit_logs',
    'credentials',
  ]);
  await db.batch(
    migration
      .split(';')
      .map((statement) => statement.trim())
      .filter(Boolean)
      .map((statement) => db.prepare(statement)),
  );
  expect((await r.flush()).status).toBe(200);
  const result = await db
    .prepare('SELECT data FROM projections WHERE id=?')
    .bind('credential:' + key.id)
    .first<{ data: string }>();
  expect(result).not.toBeNull();
  const record = z
    .object({
      id: z.string(),
      hash: z.string().regex(/^[0-9a-f]{64}$/),
      lastUsedAt: z.string(),
    })
    .parse(JSON.parse(result?.data ?? 'null'));
  expect(record.id).toBe(key.id);
  expect(record.hash).not.toBe(secret);
  const audit = await db
    .prepare("SELECT COUNT(*) AS n FROM projections WHERE kind='audit'")
    .first<{ n: number }>();
  expect(audit?.n).toBeGreaterThan(0);
});

it('retains credentials and budgets after the runtime process restarts', async () => {
  const { key, secret } = await createKey();
  await running().rpc(secret, call());
  await running().dispose();
  runtime = undefined;
  runtime = await createRuntime({ persistPath });
  expect((await runtime.rpc(secret, call())).status).toBe(200);
  expect((await usage(key.id)).dailyUsed).toBe(2);
});

it('rejects upstream redirects without following them, leaking credentials, or retrying', async () => {
  const r = running();
  const { key, secret } = await createKey();
  const before = r.stats.forwarded;
  r.stats.fault = 'redirect';
  try {
    const response = await r.rpc(secret, call());
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({
      jsonrpc: '2.0',
      id: 1,
      error: { code: -32000, message: 'upstream_http_error' },
    });
    expect(r.stats.forwarded - before).toBe(1);
    expect((await usage(key.id)).dailyUsed).toBe(1);
  } finally {
    r.stats.fault = 'healthy';
  }
});
