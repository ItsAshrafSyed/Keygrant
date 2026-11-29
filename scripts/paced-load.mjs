import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';

// Dispatch independently of response completion so slow responses do not reduce offered load.
export async function pacedLoad(count, rps, request) {
  assert(Number.isInteger(count) && count > 0 && count <= 1000);
  assert(Number.isInteger(rps) && rps > 0 && rps <= 500);
  const started = performance.now();
  const lag = await Promise.all(
    Array.from({ length: count }, async (_, id) => {
      const due = started + (id * 1000) / rps;
      while (performance.now() < due)
        await delay(Math.max(1, due - performance.now()));
      const late = performance.now() - due;
      await request(id);
      return late;
    }),
  );
  return {
    offeredRps: rps,
    schedulingLagMaxMs: Math.max(...lag),
    schedulingLagMeanMs: lag.reduce((sum, value) => sum + value, 0) / count,
  };
}

if (process.argv.includes('--self-test')) {
  const calls = [],
    start = performance.now();
  let completed = 0;
  const result = await pacedLoad(4, 100, async (id) => {
    calls.push({ id, at: performance.now() - start, completed });
    await delay(50);
    completed++;
  });
  assert.deepEqual(
    calls.map((call) => call.id),
    [0, 1, 2, 3],
  );
  assert.equal(completed, 4);
  assert(calls[1].at >= 9);
  assert.equal(calls[1].completed, 0);
  assert.equal(result.offeredRps, 100);
  await assert.rejects(pacedLoad(0, 100, async () => {}));
  await assert.rejects(pacedLoad(1, 501, async () => {}));
  process.stdout.write('Paced load scheduling self-check passed.\n');
}
