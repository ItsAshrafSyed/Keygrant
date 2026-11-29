import { describe, expect, it } from 'vitest';
import {
  authorize,
  boundedText,
  hashSecret,
  newSecret,
  parseCalls,
  periods,
  policySchema,
  price,
  ROLES,
} from '../packages/core/src/index';
const policy = policySchema.parse({
  name: 'test',
  methods: ROLES['read-only'],
  rps: 10,
  dailyCredits: 100,
});
describe('default deny and batch boundaries', () => {
  it('rejects entire mixed batch', () =>
    expect(() =>
      authorize(
        parseCalls([
          { jsonrpc: '2.0', id: 1, method: 'getBalance' },
          { jsonrpc: '2.0', id: 2, method: 'sendTransaction' },
        ]),
        policy,
      ),
    ).toThrow('method_forbidden'));
  it.each([
    '__proto__',
    'constructor',
    'getBalanceSubscribe',
    'sendBundle',
    'unknown',
  ])('rejects %s', (method) =>
    expect(() => price({ jsonrpc: '2.0', method })).toThrow(
      'unsupported_method',
    ),
  );
  it('rejects empty, invalid, duplicate and oversized batches', () => {
    for (const value of [
      [],
      {},
      [{}, {}],
      Array(101).fill({ jsonrpc: '2.0', method: 'getBalance' }),
      [
        { jsonrpc: '2.0', method: 'getBalance', id: 1 },
        { jsonrpc: '2.0', method: 'getBalance', id: 1 },
      ],
    ])
      expect(() => parseCalls(value)).toThrow();
  });
  it('accepts notifications and preserves ids', () =>
    expect(
      parseCalls([
        { jsonrpc: '2.0', method: 'getBalance' },
        { jsonrpc: '2.0', method: 'getBalance', id: 'x' },
      ]),
    ).toHaveLength(2));
  it('calculates conservative variable cost', () => {
    expect(
      price({
        jsonrpc: '2.0',
        method: 'getTransactionsForAddress',
        params: ['address'],
      }),
    ).toBe(100);
    expect(
      price({
        jsonrpc: '2.0',
        method: 'getTransactionsForAddress',
        params: ['address', { limit: 251 }],
      }),
    ).toBe(30);
    expect(() =>
      price({
        jsonrpc: '2.0',
        method: 'getTransactionsForAddress',
        params: ['address', { limit: 1001 }],
      }),
    ).toThrow();
  });
  it('uses current archival pricing', () =>
    expect(price({ jsonrpc: '2.0', method: 'getTransaction' })).toBe(1));
  it('hashes independent 256-bit random credentials', async () => {
    const a = newSecret(),
      b = newSecret();
    expect(a).not.toBe(b);
    expect(a).toMatch(/^scope_[0-9a-f]{64}$/);
    expect(await hashSecret(a)).toHaveLength(64);
  });
  it('handles year and billing boundaries', () =>
    expect(periods(Date.parse('2026-01-01T00:00:00Z'), 15)).toEqual({
      day: '2026-01-01',
      month: '2025-12-15',
    }));
  it('bounds streamed bodies', async () => {
    await expect(boundedText(new Response('abcdef').body, 3)).rejects.toThrow(
      'body_too_large',
    );
  });
});
