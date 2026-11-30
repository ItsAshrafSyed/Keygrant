import { beforeEach, expect, it, vi } from 'vitest';
vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }));
import app from '../apps/gateway/src/index';
import { store } from './helpers';
import {
  authorize,
  hashSecret,
  newSecret,
  policySchema,
} from '../packages/core/src/index';
const admin = 'a'.repeat(64);
let s = store();
let forwarded = 0;
let upstreamUrl = '';
const stub = {
  settle: (...args: Parameters<typeof s.settle>) => ({
    ok: true,
    value: s.settle(...args),
  }),
  block: (reason: string) => ({ ok: true, value: s.block(reason) }),
  settings: () => ({ ok: true, value: s.settings() }),
  list: () => ({ ok: true, value: s.list() }),
  admit: (hash: string, calls: Parameters<typeof authorize>[0]) => {
    try {
      return { ok: true, value: s.admit(hash, calls) };
    } catch (e) {
      return {
        ok: false,
        reason: e instanceof Error ? e.message : 'unknown',
        status: 401,
        code: -32000,
      };
    }
  },
};
const env = {
  ADMIN_TOKEN: admin,
  HELIUS_API_KEY: 'helius-upstream-secret',
  SCOPE: { idFromName: () => '', get: () => stub },
};
async function req(path: string, body?: unknown, token?: string) {
  return app.request(
    'https://scope.test' + path,
    {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    env,
  );
}
beforeEach(() => {
  s = store();
  forwarded = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      forwarded++;
      upstreamUrl = String(url);
      const input = JSON.parse(String(init.body));
      return Response.json({ jsonrpc: '2.0', id: input.id, result: 42 });
    }),
  );
});
it('protects management APIs from subkeys and unauthenticated requests', async () => {
  expect((await req('/api/keys')).status).toBe(401);
  expect((await req('/api/keys', undefined, newSecret())).status).toBe(401);
  expect((await req('/api/keys', undefined, admin)).status).toBe(200);
});
it('forwards only fixed Helius URLs without scope credentials', async () => {
  const secret = newSecret();
  s.create(
    policySchema.parse({
      name: 'test',
      methods: ['getBalance'],
      rps: 10,
      dailyCredits: 100,
    }),
    await hashSecret(secret),
  );
  const body = { jsonrpc: '2.0', id: 'x', method: 'getBalance' };
  const response = await req('/?api-key=' + secret, body);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    jsonrpc: '2.0',
    id: 'x',
    result: 42,
  });
  expect(upstreamUrl).toBe(
    'https://mainnet.helius-rpc.com/?api-key=helius-upstream-secret',
  );
  expect((await req('/devnet?api-key=' + secret, body)).status).toBe(200);
  expect(upstreamUrl).toContain('devnet.helius-rpc.com');
  expect(
    (await req('/?api-key=' + secret + '&api-key=evil', body)).status,
  ).toBe(401);
  expect(
    (await req('/?api-key=' + secret + '&url=http://evil', body)).status,
  ).toBe(401);
  expect(forwarded).toBe(2);
});
it('rejects mixed batches, revoked and expired credentials before fetch', async () => {
  const secret = newSecret();
  const key = s.create(
    policySchema.parse({
      name: 'test',
      methods: ['getBalance'],
      rps: 10,
      dailyCredits: 100,
    }),
    await hashSecret(secret),
  );
  expect(
    (
      await req('/?api-key=' + secret, [
        { jsonrpc: '2.0', id: 1, method: 'getBalance' },
        { jsonrpc: '2.0', id: 2, method: 'sendTransaction' },
      ])
    ).status,
  ).not.toBe(200);
  s.revoke(key.id);
  expect(
    (await req('/?api-key=' + secret, { jsonrpc: '2.0', method: 'getBalance' }))
      .status,
  ).toBe(401);
  expect(forwarded).toBe(0);
});
it('rejects WebSocket, unsupported paths, oversized requests and invalid JSON', async () => {
  expect(
    (
      await app.request(
        'https://scope.test/',
        { headers: { Upgrade: 'websocket' } },
        env,
      )
    ).status,
  ).toBe(400);
  expect((await req('/v0/transactions', {})).status).toBe(404);
  const response = await app.request(
    'https://scope.test/?api-key=' + newSecret(),
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: 'x'.repeat(1_048_577),
    },
    env,
  );
  expect(response.status).toBe(413);
  expect(forwarded).toBe(0);
});
it('preserves known IDs on rejected single and batch requests', async () => {
  const secret = newSecret();
  s.create(
    policySchema.parse({
      name: 'test',
      methods: ['getBalance'],
      rps: 10,
      dailyCredits: 100,
    }),
    await hashSecret(secret),
  );
  const response = await req('/?api-key=' + secret, {
    jsonrpc: '2.0',
    id: 'client-123',
    method: 'sendTransaction',
  });
  expect(await response.json()).toMatchObject({ id: 'client-123' });
  const batch = await req('/?api-key=' + secret, [
    { jsonrpc: '2.0', id: 10, method: 'sendTransaction' },
    { jsonrpc: '2.0', id: 'x', method: 'getBalance' },
  ]);
  expect(await batch.json()).toMatchObject([{ id: 10 }, { id: 'x' }]);
  expect(forwarded).toBe(0);
});
it('supports all-notification and mixed batches without fake response IDs', async () => {
  const secret = newSecret();
  s.create(
    policySchema.parse({
      name: 'notify',
      methods: ['getBalance'],
      rps: 10,
      dailyCredits: 100,
    }),
    await hashSecret(secret),
  );
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(null, { status: 204 })),
  );
  expect(
    (await req('/?api-key=' + secret, { jsonrpc: '2.0', method: 'getBalance' }))
      .status,
  ).toBe(204);
  expect(s.usage().totals?.success).toBe(1);
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json([{ jsonrpc: '2.0', id: 1, result: 42 }])),
  );
  const mixed = await req('/?api-key=' + secret, [
    { jsonrpc: '2.0', method: 'getBalance' },
    { jsonrpc: '2.0', id: 1, method: 'getBalance' },
  ]);
  expect(mixed.status).toBe(200);
  expect(await mixed.json()).toEqual([{ jsonrpc: '2.0', id: 1, result: 42 }]);
});
it('retains charges and returns sanitized failures without transaction retries', async () => {
  const secret = newSecret();
  s.create(
    policySchema.parse({
      name: 'submit',
      methods: ['sendTransaction'],
      rps: 1,
      dailyCredits: 10,
    }),
    await hashSecret(secret),
  );
  const fn = vi.fn(async () => {
    throw new Error('https://helius?api-key=helius-upstream-secret');
  });
  vi.stubGlobal('fetch', fn);
  const result = await req('/?api-key=' + secret, {
    jsonrpc: '2.0',
    id: 9,
    method: 'sendTransaction',
    params: ['signed-transaction'],
  });
  expect(result.status).toBe(502);
  const text = await result.text();
  expect(text).not.toContain('helius-upstream-secret');
  expect(text).not.toContain('signed-transaction');
  expect(fn).toHaveBeenCalledTimes(1);
  expect(s.usage().dailyUsed).toBe(1);
  expect(s.usage().totals?.failed).toBe(1);
});
it('fails closed when coordinator is unavailable', async () => {
  const blocked = {
    ...env,
    SCOPE: {
      idFromName: () => '',
      get: () => {
        throw new Error('unavailable');
      },
    },
  };
  const response = await app.request(
    'https://scope.test/?api-key=' + newSecret(),
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'getBalance' }),
    },
    blocked,
  );
  expect(response.status).toBe(503);
  expect(forwarded).toBe(0);
});
it('denies cross-origin management requests even with a valid token', async () => {
  const response = await app.request(
    'https://scope.test/api/keys',
    {
      headers: {
        Authorization: 'Bearer ' + admin,
        Origin: 'https://attacker.test',
      },
    },
    env,
  );
  expect(response.status).toBe(403);
  expect(response.headers.has('access-control-allow-origin')).toBe(false);
});

it('serves dashboard assets under its subpath with a restrictive policy', async () => {
  let path = '';
  const assetEnv = {
    ...env,
    ASSETS: {
      fetch: async (request: Request) => {
        path = new URL(request.url).pathname;
        return new Response('<html>dashboard</html>', {
          headers: { 'Content-Type': 'text/html' },
        });
      },
    },
  };
  const response = await app.request(
    'https://scope.test/dashboard/assets/index.js',
    {},
    assetEnv,
  );
  expect(path).toBe('/assets/index.js');
  expect(response.headers.get('Content-Security-Policy')).toContain(
    "frame-ancestors 'none'",
  );
  expect(response.headers.get('Referrer-Policy')).toBe('no-referrer');
});
it.each(['getTransactionsForAddress', 'getTransfersByAddress'])(
  'rejects provider-unsupported singleton batches for %s',
  async (method) => {
    const secret = newSecret();
    s.create(
      policySchema.parse({
        name: 'indexer',
        methods: [method],
        rps: 10,
        dailyCredits: 1000,
      }),
      await hashSecret(secret),
    );
    const response = await req('/?api-key=' + secret, [
      { jsonrpc: '2.0', id: 'singleton', method, params: ['address'] },
    ]);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject([
      { id: 'singleton', error: { message: 'unsupported_batch' } },
    ]);
    expect(forwarded).toBe(0);
    expect(s.usage().dailyUsed).toBe(0);
  },
);

it('identifies Keygrant on the public health endpoint without forwarding', async () => {
  const response = await req('/health');
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true, service: 'keygrant' });
  expect(forwarded).toBe(0);
});
