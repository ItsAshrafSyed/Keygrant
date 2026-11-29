// Runs only the bundled local Worker, SQLite DO and mocked Helius service.
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir, loadavg, cpus } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { build } from 'esbuild';
import { pacedLoad } from './paced-load.mjs';

const { values } = parseArgs({
  options: {
    count: { type: 'string', default: '500' },
    rps: { type: 'string' },
  },
});
const count = Number(values.count);
assert(
  Number.isInteger(count) && count >= 100 && count <= 1000,
  'count must be 100–1000 so the benchmark never exceeds configured 1000 RPS',
);
const targetRps = values.rps === undefined ? undefined : Number(values.rps);
assert(
  targetRps === undefined || [10, 50, 100, 250, 500].includes(targetRps),
  'rps must be 10, 50, 100, 250 or 500',
);
const levels = targetRps === undefined ? [1, 10, 50] : [count];
const directory = await mkdtemp(join(tmpdir(), 'rpc-scope-local-benchmark-'));
const require = createRequire(import.meta.url);
const modulePath = join(directory, 'runtime.mjs');
const report = {
  status: 'incomplete',
  claim:
    'Local Miniflare gateway added wall latency over a direct Worker-to-identical-mocked-upstream baseline. One coordinator. No external RPC traffic.',
  host: {
    platform: process.platform,
    architecture: process.arch,
    logicalCpus: cpus().length,
    loadAverage: loadavg(),
  },
  parameters: {
    requestsPerRun: count,
    runsPerConcurrency: 5,
    concurrency: levels,
    offeredRps: targetRps ?? null,
    mockDelayMs: 0,
    warmupRequests: 20,
  },
  runs: [],
  summary: [],
  quotaChecks: [],
  limits: [
    'Local scheduling and Node-to-workerd bridge are included.',
    'No isolated Worker CPU or production capacity claim.',
    'Contention is inferred from concurrency scaling against one shared coordinator, not a direct queue-time measurement.',
  ],
};
let runtime;
let phase = 'runtime startup';
let responseState;
const pause = () => new Promise((resolve) => setTimeout(resolve, 1100));
const quantile = (values, q) =>
  values[
    Math.min(values.length - 1, Math.max(0, Math.ceil(values.length * q) - 1))
  ];
const call = (id) => ({ jsonrpc: '2.0', id, method: 'getHealth' });
try {
  await build({
    entryPoints: ['tests/runtime-harness.ts'],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    plugins: [
      {
        name: 'absolute-runtime-dependencies',
        setup(builder) {
          builder.onResolve({ filter: /^(miniflare|esbuild)$/ }, (args) => ({
            path: require.resolve(args.path),
            external: true,
          }));
        },
      },
    ],
  }).then((result) => writeFile(modulePath, result.outputFiles[0].text));
  const { createRuntime, TEST_SETTINGS } = await import(
    pathToFileURL(modulePath).href
  );
  runtime = await createRuntime();
  phase = 'configure benchmark limits';
  const settings = {
    ...TEST_SETTINGS,
    dailyCredits: 1_000_000,
    monthlyCredits: 1_000_000_000,
  };
  assert.equal(
    (await runtime.api('/api/settings', 'PUT', settings)).status,
    200,
  );
  async function key(name, credits = 1_000_000) {
    phase = 'create benchmark credential: ' + name;
    responseState = undefined;
    const response = await runtime.api('/api/keys', 'POST', {
      name,
      methods: ['getHealth'],
      rps: 1000,
      dailyCredits: credits,
      monthlyCredits: credits,
    });
    assert.equal(response.status, 201);
    responseState = {
      status: response.status,
      bodyUsed: response.bodyUsed,
      bodyLocked: response.body?.locked ?? false,
    };
    const output = await response.json();
    assert.match(output.secret, /^scope_[0-9a-f]{64}$/);
    return output;
  }
  const issued = await key('benchmark');
  phase = 'warmup';
  responseState = undefined;
  for (let id = 0; id < 20; id++) {
    const response = await runtime.rpc(issued.secret, call(id));
    assert.equal(response.status, 200);
    await response.arrayBuffer();
  }
  async function sample(side, concurrency, requests) {
    let next = 0,
      success = 0,
      blocked = 0,
      errors = 0;
    const times = [];
    const before =
      side === 'gateway' ? runtime.stats.forwarded : runtime.stats.direct;
    const started = performance.now();
    const request = async (id) => {
      const at = performance.now();
      try {
        const response =
          side === 'gateway'
            ? await runtime.rpc(issued.secret, call(id))
            : await runtime.api('/__test/direct', 'POST', call(id));
        const body = await response.json();
        if (
          response.status === 200 &&
          body.jsonrpc === '2.0' &&
          body.id === id &&
          body.result === 'ok'
        ) {
          success++;
          times.push(performance.now() - at);
        } else if (
          response.status === 429 &&
          body.id === id &&
          body.error?.code === -32005
        )
          blocked++;
        else errors++;
      } catch {
        errors++;
      }
    };
    const pacing =
      targetRps === undefined
        ? null
        : await pacedLoad(requests, targetRps, request);
    if (targetRps === undefined)
      await Promise.all(
        Array.from({ length: concurrency }, async () => {
          while (next < requests) await request(next++);
        }),
      );
    const elapsedMs = performance.now() - started;
    const upstreamCalls =
      (side === 'gateway' ? runtime.stats.forwarded : runtime.stats.direct) -
      before;
    assert.equal(success, requests, `${side}: all timed requests must succeed`);
    assert.equal(
      upstreamCalls,
      requests,
      `${side}: work must reach mocked upstream exactly once`,
    );
    assert.equal(blocked, 0);
    assert.equal(errors, 0);
    times.sort((a, b) => a - b);
    return {
      side,
      concurrency,
      pacing,
      requested: requests,
      success,
      blocked,
      errors,
      upstreamCalls,
      elapsedMs,
      throughputRps: (success * 1000) / elapsedMs,
      p50Ms: quantile(times, 0.5),
      p95Ms: quantile(times, 0.95),
      p99Ms: quantile(times, 0.99),
    };
  }
  for (const concurrency of levels) {
    for (let run = 0; run < 5; run++) {
      const sides = run % 2 ? ['gateway', 'baseline'] : ['baseline', 'gateway'];
      for (const side of sides) {
        phase = `latency sample: ${side}, concurrency ${concurrency}, run ${run}`;
        responseState = undefined;
        await pause();
        report.runs.push({ run, ...(await sample(side, concurrency, count)) });
      }
    }
    const gateway = report.runs.filter(
      (run) => run.concurrency === concurrency && run.side === 'gateway',
    );
    const metric = (name) => {
      const values = gateway.map((run) => run[name]).sort((a, b) => a - b);
      return {
        median: quantile(values, 0.5),
        min: values[0],
        max: values.at(-1),
      };
    };
    report.summary.push({
      concurrency,
      offeredRps: targetRps ?? null,
      throughputRps: metric('throughputRps'),
      p50Ms: metric('p50Ms'),
      p95Ms: metric('p95Ms'),
      p99Ms: metric('p99Ms'),
    });
    const paired = report.runs
      .filter(
        (run) => run.concurrency === concurrency && run.side === 'gateway',
      )
      .map((run) => {
        const baseline = report.runs.find(
          (other) =>
            other.concurrency === concurrency &&
            other.run === run.run &&
            other.side === 'baseline',
        );
        return {
          p50Ms: run.p50Ms - baseline.p50Ms,
          p95Ms: run.p95Ms - baseline.p95Ms,
          p99Ms: run.p99Ms - baseline.p99Ms,
        };
      });
    for (const name of ['p50Ms', 'p95Ms', 'p99Ms']) {
      const values = paired.map((run) => run[name]).sort((a, b) => a - b);
      report.summary.at(-1)['added' + name[0].toUpperCase() + name.slice(1)] = {
        median: quantile(values, 0.5),
        min: values[0],
        max: values.at(-1),
      };
    }
  }
  async function quotaBurst(secrets, expected, label) {
    phase = 'quota burst dispatch: ' + label;
    responseState = undefined;
    await pause();
    const before = runtime.stats.forwarded;
    const responses = await Promise.all(
      Array.from({ length: 100 }, (_, id) =>
        runtime.rpc(secrets[id % secrets.length], call(id)),
      ),
    );
    let success = 0,
      blocked = 0;
    for (let id = 0; id < responses.length; id++) {
      phase = `quota burst response: ${label}, index ${id}`;
      const response = responses[id];
      responseState = {
        status: response.status,
        bodyUsed: response.bodyUsed,
        bodyLocked: response.body?.locked ?? false,
      };
      const body = await response.json();
      assert.equal(body.id, id);
      if (response.status === 200) {
        assert.equal(body.result, 'ok');
        success++;
      } else {
        assert.equal(response.status, 429);
        assert.equal(body.error.code, -32005);
        blocked++;
      }
    }
    assert.equal(success, expected);
    assert.equal(runtime.stats.forwarded - before, expected);
    report.quotaChecks.push({
      label,
      concurrentAttempts: 100,
      success,
      blocked,
      upstreamCalls: runtime.stats.forwarded - before,
      expected,
    });
  }
  const limited = await key('budget-seven', 7);
  await quotaBurst([limited.secret], 7, 'per-key budget');
  const a = await key('global-a');
  const b = await key('global-b');
  phase = 'read usage before global quota check';
  responseState = undefined;
  const current = await (await runtime.api('/api/usage')).json();
  phase = 'configure global quota check';
  assert.equal(
    (
      await runtime.api('/api/settings', 'PUT', {
        ...settings,
        dailyCredits: current.dailyUsed + 17,
        monthlyCredits: current.monthlyUsed + 17,
      })
    ).status,
    200,
  );
  await quotaBurst(
    [a.secret, b.secret],
    17,
    'global shared budget across keys',
  );
  phase = 'read usage after global quota check';
  responseState = undefined;
  const after = await (await runtime.api('/api/usage')).json();
  assert.equal(after.dailyUsed, current.dailyUsed + 17);
  assert.equal(after.monthlyUsed, current.monthlyUsed + 17);
  report.status = 'verified-local-runtime';
} catch (error) {
  report.failureStage = phase;
  report.failureResponse = responseState;
  report.failureFrames =
    error instanceof Error
      ? error.stack
          ?.split('\n')
          .filter(
            (line) =>
              /^\s+at /.test(line) &&
              /(?:benchmark-local\.mjs|runtime\.mjs):\d+/.test(line),
          )
          .map((line) => line.trim())
      : [];
  report.reason = error instanceof Error ? error.message : 'Benchmark failed';
  report.status = report.reason.startsWith(
    'Local Cloudflare runtime cannot start: localhost listener',
  )
    ? 'blocked'
    : 'failed';
  process.exitCode = 1;
} finally {
  await runtime?.dispose();
  await rm(directory, { recursive: true, force: true });
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
}
