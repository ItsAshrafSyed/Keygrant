// Adapted from helius-labs/helius-rpc-proxy handleRPC, MIT. See THIRD_PARTY_NOTICES.md.
import {
  boundedText,
  MAX_RESPONSE_BYTES,
  ScopeError,
} from '../../../packages/core/src/index';
export async function forward(
  payload: string,
  network: 'mainnet' | 'devnet',
  secret: string,
): Promise<{ body: string; status: number; latency: number }> {
  const target = new URL(
    network === 'mainnet'
      ? 'https://mainnet.helius-rpc.com/'
      : 'https://devnet.helius-rpc.com/',
  );
  target.searchParams.set('api-key', secret);
  const started = Date.now();
  const response = await fetch(target, {
    method: 'POST',
    body: payload,
    redirect: 'manual',
    signal: AbortSignal.timeout(15000),
    headers: {
      'Content-Type': 'application/json',
      'X-Helius-Cloudflare-Proxy': 'true',
    },
  });
  const body = await boundedText(response.body, MAX_RESPONSE_BYTES);
  if (!response.ok) throw new ScopeError('upstream_http_error', 502, -32000);
  // Never reflect an upstream credential embedded in error text or an echoed field.
  if (!body.trim())
    return { body: '', status: 204, latency: Date.now() - started };
  let decoded: unknown;
  try {
    decoded = JSON.parse(body);
  } catch {
    throw new ScopeError('invalid_upstream_json', 502, -32000);
  }
  let normalized = JSON.stringify(decoded);
  let decodeBudget = MAX_RESPONSE_BYTES * 4;
  while (true) {
    if (
      normalized.includes(secret) ||
      normalized.includes(encodeURIComponent(secret))
    )
      throw new ScopeError('unsafe_upstream_response', 502, -32000);
    if (!/%[0-9a-f]{2}/i.test(normalized)) break;
    decodeBudget -= normalized.length;
    if (decodeBudget < 0)
      throw new ScopeError('unsafe_upstream_response', 502, -32000);
    const next = normalized.replace(/%([0-9a-f]{2})/gi, (_, hex: string) =>
      String.fromCharCode(Number.parseInt(hex, 16)),
    );
    if (next === normalized) break;
    normalized = next;
  }
  return { body, status: response.status, latency: Date.now() - started };
}
