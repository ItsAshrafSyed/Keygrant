import { afterEach, expect, it, vi } from 'vitest';
import { forward } from '../apps/gateway/src/upstream';
afterEach(() => vi.unstubAllGlobals());
it('blocks upstream credentials even when JSON unicode-escaped', async () => {
  const secret = 'upstream-secret';
  const escaped = Array.from(
    secret,
    (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'),
  ).join('');
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(
          '{"jsonrpc":"2.0","id":1,"error":{"code":-1,"message":"' +
            escaped +
            '"}}',
        ),
    ),
  );
  await expect(forward('{}', 'mainnet', secret)).rejects.toThrow(
    'unsafe_upstream_response',
  );
});
it('never retries a transaction on timeout or HTTP failure', async () => {
  const fn = vi.fn(async () => {
    throw new Error('sensitive url with api-key=secret');
  });
  vi.stubGlobal('fetch', fn);
  await expect(
    forward('{"method":"sendTransaction"}', 'mainnet', 'secret'),
  ).rejects.toThrow();
  expect(fn).toHaveBeenCalledTimes(1);
});
it('does not follow redirects or forward inbound headers', async () => {
  const fn = vi.fn(async (_url: unknown, _init: RequestInit) =>
    Response.json({ jsonrpc: '2.0', id: 1, result: 42 }),
  );
  vi.stubGlobal('fetch', fn);
  await forward('{}', 'devnet', 'secret');
  expect(fn.mock.calls[0][1]).toMatchObject({
    method: 'POST',
    redirect: 'manual',
    headers: {
      'Content-Type': 'application/json',
      'X-Helius-Cloudflare-Proxy': 'true',
    },
  });
});
it('blocks fully and repeatedly percent-encoded credentials in provider URLs', async () => {
  const secret = 'upstream-secret';
  const encode = (value: string) =>
    Array.from(value, (c) => '%' + c.charCodeAt(0).toString(16)).join('');
  for (const value of [encode(secret), encode(encode(secret))]) {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          jsonrpc: '2.0',
          id: 1,
          error: { code: -1, message: 'https://provider/?api-key=' + value },
        }),
      ),
    );
    await expect(forward('{}', 'mainnet', secret)).rejects.toThrow(
      'unsafe_upstream_response',
    );
  }
});
it('rejects upstream redirects without following Location or resubmitting', async () => {
  for (const status of [301, 302, 303, 307, 308]) {
    const fn = vi.fn(
      async () =>
        new Response(null, {
          status,
          headers: {
            Location: 'https://untrusted.example/?api-key=upstream-secret',
          },
        }),
    );
    vi.stubGlobal('fetch', fn);
    await expect(
      forward('{"method":"sendTransaction"}', 'mainnet', 'upstream-secret'),
    ).rejects.toMatchObject({ reason: 'upstream_http_error', status: 502 });
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn.mock.calls[0]).toHaveLength(2);
    expect(fn).toHaveBeenCalledWith(
      expect.any(URL),
      expect.objectContaining({ redirect: 'manual' }),
    );
  }
});
