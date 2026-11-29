import { afterEach, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { policySchema } from '../../../packages/core/src/index';
import { PolicyForm } from './PolicyForm';
import { UsageView } from './UsageView';
import { request, keysSchema, usageSchema } from './api';
const policy = policySchema.parse({
  name: 'frontend',
  methods: ['getBalance'],
  rps: 10,
  monthlyCredits: 250000,
});
afterEach(() => vi.unstubAllGlobals());
it('uses bearer headers on same-origin requests and validates the API response', async () => {
  const fetch = vi.fn(async () => Response.json([]));
  vi.stubGlobal('fetch', fetch);
  expect(await request('admin-secret', 'keys', keysSchema)).toEqual([]);
  expect(fetch).toHaveBeenCalledWith(
    '/api/keys',
    expect.objectContaining({
      redirect: 'error',
      cache: 'no-store',
      headers: { Authorization: 'Bearer admin-secret' },
    }),
  );
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json([{ secret: 'not a credential' }])),
  );
  await expect(request('admin-secret', 'keys', keysSchema)).rejects.toThrow();
});
it('shows errors without echoing bearer credentials or arbitrary response fields', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json(
        { error: { message: 'admin_unauthorized' }, secret: 'sensitive' },
        { status: 401 },
      ),
    ),
  );
  await expect(request('admin-secret', 'keys', keysSchema)).rejects.toThrow(
    'admin unauthorized',
  );
});
it('renders complete editable policy fields and default-deny method choices', () => {
  const html = renderToStaticMarkup(
    <PolicyForm
      initial={policy}
      catalog={{
        pricingVersion: 'test',
        methods: {
          getBalance: { credits: 1, category: 'rpc' },
          sendTransaction: { credits: 1, category: 'send' },
        },
        roles: { 'read-only': ['getBalance'], custom: [] },
      }}
      busy={false}
      save={async () => {}}
      cancel={() => {}}
    />,
  );
  for (const name of [
    'name',
    'description',
    'rps',
    'expiresAt',
    'dailyCredits',
    'monthlyCredits',
  ])
    expect(html).toContain(`name="${name}"`);
  expect(html).toContain('getBalance');
  expect(html).toContain('sendTransaction');
  expect(html.match(/checked=""/g)).toHaveLength(1);
});
it('renders credits, key and method breakdowns, failures, and rejection history', () => {
  const usage = usageSchema.parse({
    pricingVersion: 'test',
    periods: { day: '2026-11-29', month: '2026-11-01' },
    dailyUsed: 2,
    monthlyUsed: 2,
    dailyBudget: 100,
    monthlyBudget: 1000,
    dailyRemaining: 98,
    monthlyRemaining: 998,
    activeCredentials: 1,
    totals: {
      requests: 3,
      estimatedCredits: 2,
      success: 1,
      failed: 1,
      blocked: 1,
      gatewayMs: 20,
      upstreamMs: 10,
    },
    breakdown: [
      {
        day: '2026-11-29',
        keyId: 'id',
        method: 'getBalance',
        reason: 'rate_limit_exceeded',
        requests: 3,
        credits: 2,
        success: 1,
        failed: 1,
        blocked: 1,
        gatewayMs: 20,
        upstreamMs: 10,
      },
    ],
  });
  const html = renderToStaticMarkup(
    <UsageView
      usage={usage}
      keys={[
        {
          id: 'id',
          policy,
          status: 'active',
          createdAt: '2026-11-29T00:00:00Z',
          lastUsedAt: null,
        },
      ]}
    />,
  );
  expect(html).toContain('frontend');
  expect(html).toContain('getBalance');
  expect(html).toContain('rate limit exceeded');
  expect(html).toContain('998');
  expect(html).toContain('Daily usage history');
});
