import { performance } from 'node:perf_hooks';
import { parseArgs } from 'node:util';
import assert from 'node:assert/strict';
const { values } = parseArgs({
  options: {
    url: { type: 'string' },
    'credential-file': { type: 'string' },
    count: { type: 'string', default: '20' },
    concurrency: { type: 'string', default: '1' },
  },
});
if (!values.url || !values['credential-file'])
  throw new Error(
    'Use --url for an authorized staging deployment and --credential-file for an owner-only generated credential. This sends billable getHealth calls.',
  );
const { readProtectedFile, deploymentUrl } =
  await import('../packages/cli/dist/client.js').catch(() => {
    throw new Error('Build the CLI with client export first.');
  });
const origin = deploymentUrl(values.url);
const { secret } = JSON.parse(
  await readProtectedFile(values['credential-file']),
);
assert.match(secret, /^scope_[0-9a-f]{64}$/);
const count = Number(values.count),
  concurrency = Number(values.concurrency);
assert(Number.isInteger(count) && count > 0 && count <= 10000);
assert(Number.isInteger(concurrency) && concurrency > 0 && concurrency <= 100);
const runs = [];
for (let run = 0; run < 5; run++) {
  const latencies = [];
  let success = 0,
    blocked = 0,
    errors = 0,
    next = 0;
  const start = performance.now();
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (next < count) {
        const id = next++;
        const at = performance.now();
        try {
          const response = await fetch(origin + '/', {
            method: 'POST',
            headers: {
              Authorization: 'Bearer ' + secret,
              'Content-Type': 'application/json',
            },
            redirect: 'error',
            signal: AbortSignal.timeout(20000),
            body: JSON.stringify({ jsonrpc: '2.0', id, method: 'getHealth' }),
          });
          const output = await response.json();
          if (response.ok && output.id === id && output.result === 'ok') {
            success++;
            latencies.push(performance.now() - at);
          } else if (response.status === 429) {
            blocked++;
          } else {
            errors++;
          }
        } catch {
          errors++;
        }
      }
    }),
  );
  const ms = performance.now() - start;
  latencies.sort((a, b) => a - b);
  runs.push({
    run,
    requested: count,
    success,
    blocked,
    errors,
    durationMs: ms,
    successfulRps: success / (ms / 1000),
    p50Ms: latencies[Math.floor(latencies.length * 0.5)] ?? null,
    p95Ms: latencies[Math.floor(latencies.length * 0.95)] ?? null,
  });
}
process.stdout.write(
  JSON.stringify(
    {
      scope:
        'End-to-end staging HTTPS including Helius latency, single client, no retries. Rejections excluded from successful latency. Not a coordinator capacity claim.',
      runs,
    },
    null,
    2,
  ) + '\n',
);
if (runs.some((r) => r.errors || r.blocked)) process.exitCode = 1;
