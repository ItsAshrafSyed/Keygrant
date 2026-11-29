import { Hono } from 'hono';
import {
  boundedText,
  hashSecret,
  MAX_BODY_BYTES,
  METHODS,
  newSecret,
  parseCalls,
  policySchema,
  PRICING_VERSION,
  ROLES,
  ScopeError,
  settingsSchema,
  validateResponse,
  type RpcCall,
} from '../../../packages/core/src/index';
import type { Env } from './env';
import { forward } from './upstream';
export { ScopeCoordinator } from './coordinator';
async function unwrap<T>(
  pending: Promise<
    | { ok: true; value: T }
    | { ok: false; reason: string; status: number; code: number }
  >,
): Promise<T> {
  const r = await pending;
  if (!r.ok) throw new ScopeError(r.reason, r.status, r.code);
  return r.value;
}
const app = new Hono<{
  Bindings: Env;
  Variables: {
    rejectionRecorded: boolean;
    requestAdmitted: boolean;
    rpcCalls: RpcCall[];
    rpcBatch: boolean;
  };
}>();
const coordinator = (env: Env) =>
  env.SCOPE.get(env.SCOPE.idFromName('deployment'));
app.use('*', async (c, next) => {
  c.header('Cache-Control', 'no-store');
  c.header('Referrer-Policy', 'no-referrer');
  c.header('X-Content-Type-Options', 'nosniff');
  if (c.req.header('Upgrade'))
    throw new ScopeError('unsupported_transport', 400);
  await next();
});
app.onError(async (error, c) => {
  const e =
    error instanceof ScopeError
      ? error
      : new ScopeError('service_unavailable', 503, -32000);
  if (
    !c.req.path.startsWith('/api/') &&
    !c.get('rejectionRecorded') &&
    !c.get('requestAdmitted')
  ) {
    try {
      await unwrap(coordinator(c.env).block(e.reason));
    } catch {
      /* Enforcement already failed closed. */
    }
  }
  const calls = c.get('rpcCalls');
  const expected = calls?.filter((call) => call.id !== undefined);
  if (expected && !expected.length)
    return new Response(null, { status: e.status });
  const replies = expected?.map((call) => ({
    jsonrpc: '2.0',
    id: call.id,
    error: { code: e.code, message: e.reason },
  }));
  const body = replies
    ? c.get('rpcBatch')
      ? replies
      : replies[0]
    : { jsonrpc: '2.0', id: null, error: { code: e.code, message: e.reason } };
  return new Response(JSON.stringify(body), {
    status: e.status,
    headers: { 'Content-Type': 'application/json' },
  });
});
app.use('/api/*', async (c, next) => {
  const auth = c.req.header('Authorization');
  const expected = c.env.ADMIN_TOKEN;
  if (
    !expected ||
    expected.length < 32 ||
    !auth?.startsWith('Bearer ') ||
    auth.length > 512
  )
    throw new ScopeError('admin_unauthorized', 401);
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(expected),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
  const signature = await crypto.subtle.sign(
    'HMAC',
    key,
    encoder.encode(expected),
  );
  if (
    !(await crypto.subtle.verify(
      'HMAC',
      key,
      signature,
      encoder.encode(auth.slice(7)),
    ))
  )
    throw new ScopeError('admin_unauthorized', 401);
  const origin = c.req.header('Origin');
  if (origin && origin !== new URL(c.req.url).origin)
    throw new ScopeError('admin_origin_forbidden', 403);
  await next();
});
async function json(request: Request): Promise<unknown> {
  if (
    !request.headers
      .get('content-type')
      ?.toLowerCase()
      .startsWith('application/json')
  )
    throw new ScopeError('content_type_required', 415);
  try {
    return JSON.parse(await boundedText(request.body, MAX_BODY_BYTES));
  } catch (e) {
    if (e instanceof ScopeError) throw e;
    throw new ScopeError('invalid_json', 400, -32700);
  }
}
app.get('/health', (c) => c.json({ ok: true, service: 'rpc-scope' }));
app.get('/api/status', async (c) =>
  c.json({
    ok: true,
    upstreamConfigured: !!c.env.HELIUS_API_KEY,
    pricingVersion: PRICING_VERSION,
    settings: await unwrap(coordinator(c.env).settings()),
  }),
);
app.get('/api/catalog', (c) =>
  c.json({ methods: METHODS, roles: ROLES, pricingVersion: PRICING_VERSION }),
);
app.get('/api/keys', async (c) =>
  c.json(await unwrap(coordinator(c.env).list())),
);
app.post('/api/keys', async (c) => {
  const r = policySchema.safeParse(await json(c.req.raw));
  if (!r.success) throw new ScopeError('invalid_policy');
  const secret = newSecret();
  const key = await unwrap(
    coordinator(c.env).create(r.data, await hashSecret(secret)),
  );
  return c.json({ key, secret }, 201);
});
app.put('/api/keys/:id', async (c) => {
  const r = policySchema.safeParse(await json(c.req.raw));
  if (!r.success) throw new ScopeError('invalid_policy');
  return c.json(
    await unwrap(coordinator(c.env).update(c.req.param('id'), r.data)),
  );
});
app.post('/api/keys/:id/rotate', async (c) => {
  const secret = newSecret();
  const key = await unwrap(
    coordinator(c.env).rotate(c.req.param('id'), await hashSecret(secret)),
  );
  return c.json({ key, secret });
});
app.post('/api/keys/:id/revoke', async (c) =>
  c.json(await unwrap(coordinator(c.env).revoke(c.req.param('id')))),
);
app.get('/api/settings', async (c) =>
  c.json(await unwrap(coordinator(c.env).settings())),
);
app.put('/api/settings', async (c) => {
  const r = settingsSchema.safeParse(await json(c.req.raw));
  if (!r.success) throw new ScopeError('invalid_settings');
  return c.json(await unwrap(coordinator(c.env).configure(r.data)));
});
app.post('/api/upstream/audit', async (c) => {
  const input = await json(c.req.raw);
  if (
    !input ||
    typeof input !== 'object' ||
    !('action' in input) ||
    !['configured', 'rotated'].includes(String(input.action)) ||
    Object.keys(input).length !== 1
  )
    throw new ScopeError('invalid_action');
  return c.json(
    await unwrap(coordinator(c.env).upstreamAudit(String(input.action))),
  );
});
app.get('/api/usage', async (c) =>
  c.json(await unwrap(coordinator(c.env).usage(c.req.query('key')))),
);
app.get('/api/audit', async (c) =>
  c.json(await unwrap(coordinator(c.env).audits())),
);
for (const path of ['/', '/devnet']) {
  app.options(path, (c) => {
    c.header('Access-Control-Allow-Origin', '*');
    c.header('Access-Control-Allow-Methods', 'POST, OPTIONS');
    c.header('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    return c.body(null, 204);
  });
  app.post(path, async (c) => {
    c.header('Access-Control-Allow-Origin', '*');
    const url = new URL(c.req.url);
    const query = url.searchParams.getAll('api-key');
    const bearer = c.req.header('Authorization');
    if (
      [...url.searchParams.keys()].some((k) => k !== 'api-key') ||
      query.length > 1 ||
      (bearer && query.length)
    )
      throw new ScopeError('invalid_credentials', 401);
    const secret =
      query[0] ?? (bearer?.startsWith('Bearer ') ? bearer.slice(7) : '');
    if (!/^scope_[0-9a-f]{64}$/.test(secret))
      throw new ScopeError('invalid_credential', 401);
    if (!c.env.HELIUS_API_KEY)
      throw new ScopeError('upstream_unconfigured', 503);
    const payload = await json(c.req.raw);
    const calls = parseCalls(payload);
    c.set('rpcCalls', calls);
    c.set('rpcBatch', Array.isArray(payload));
    if (
      Array.isArray(payload) &&
      calls.some((call) =>
        ['getTransactionsForAddress', 'getTransfersByAddress'].includes(
          call.method,
        ),
      )
    )
      throw new ScopeError('unsupported_batch');
    const started = Date.now();
    const stub = coordinator(c.env);
    let reservation;
    try {
      reservation = await unwrap(stub.admit(await hashSecret(secret), calls));
    } catch (e) {
      c.set('rejectionRecorded', true);
      throw e;
    }
    c.set('requestAdmitted', true);
    try {
      const response = await forward(
        JSON.stringify(payload),
        path === '/devnet' ? 'devnet' : 'mainnet',
        c.env.HELIUS_API_KEY,
      );
      let output: unknown;
      try {
        output = response.body ? JSON.parse(response.body) : null;
      } catch {
        throw new ScopeError('invalid_upstream_json', 502, -32000);
      }
      validateResponse(calls, output, Array.isArray(payload));
      await unwrap(
        stub.settle(
          reservation.id,
          calls,
          output,
          Date.now() - started,
          response.latency,
          true,
        ),
      );
      if (calls.every((call) => call.id === undefined))
        return c.body(null, 204);
      return new Response(response.body, {
        status: response.status,
        headers: { 'Content-Type': 'application/json' },
      });
    } catch (error) {
      await unwrap(
        stub.settle(
          reservation.id,
          calls,
          null,
          Date.now() - started,
          0,
          false,
        ),
      );
      if (error instanceof ScopeError) throw error;
      throw new ScopeError('upstream_unavailable', 502, -32000);
    }
  });
}
app.get('/dashboard', (c) => c.redirect('/dashboard/'));
app.get('/dashboard/*', async (c) => {
  const assetUrl = new URL(c.req.url);
  assetUrl.pathname = assetUrl.pathname.slice('/dashboard'.length);
  assetUrl.search = '';
  const response = await c.env.ASSETS.fetch(new Request(assetUrl));
  const headers = new Headers(response.headers);
  headers.set(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  );
  headers.set('Referrer-Policy', 'no-referrer');
  return new Response(response.body, { status: response.status, headers });
});
app.all('*', () => {
  throw new ScopeError('unsupported_path_or_transport', 404);
});
export default app;
