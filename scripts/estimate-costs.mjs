// Pricing model, not measured Cloudflare billing. Inputs are explicit below.
import assert from 'node:assert/strict';
const million = 1_000_000;
const exportsPerMonth = 20 * 60 * 24 * 30;
const alarmCalls = 60 * 24 * 30;
const worker = (n, cpuMs) =>
  5 +
  (Math.max(n - 10 * million, 0) / million) * 0.3 +
  (Math.max(n * cpuMs - 30 * million, 0) / million) * 0.02;
const coordinatorRequests = (n) =>
  Math.ceil(Math.max(2 * n + alarmCalls - million, 0) / million) * 0.15;
const sqlWrites = (n, rows, exportRows) =>
  Math.max(
    n * rows + exportsPerMonth * exportRows + alarmCalls - 50 * million,
    0,
  ) / million;
const cases = [million, 10 * million, 100 * million].map((n) => ({
  requests: n,
  originalProxy: { low: worker(n, 1), high: worker(n, 10) },
  before: {
    modeledRowsPerRequest: 26,
    low: worker(n, 1) + coordinatorRequests(n) + sqlWrites(n, 26, 2),
    high: worker(n, 10) + coordinatorRequests(n) + sqlWrites(n, 26, 2),
  },
  after: {
    modeledRowsPerRequest: 8,
    low: worker(n, 1) + coordinatorRequests(n) + sqlWrites(n, 8, 4),
    high: worker(n, 10) + coordinatorRequests(n) + sqlWrites(n, 8, 4),
  },
}));
for (const item of cases) {
  assert(item.after.low < item.before.low || item.requests === million);
  assert(item.after.high >= item.after.low);
}
assert(Math.abs(cases[1].after.low - 41.4992) < 1e-9);
assert.equal(coordinatorRequests(0), 0);
assert.equal(sqlWrites(0, 8, 4), 0);
process.stdout.write(
  JSON.stringify(
    {
      kind: 'modeled-cost-not-benchmark',
      asOf: '2026-11-29',
      assumptions: {
        workerCpuMs: [1, 10],
        activeKeys: 10,
        methodsPerKey: 1,
        days: 30,
        exportsPerMonth,
        alarmCalls,
        doDuration:
          'one 128MB object at most 331776 GB-seconds per 30 days, within 400000 included',
        storageAndReads:
          'within included allowances; other account workloads excluded',
        billing:
          'DO RPC request overage rounded up to 1M units per official compute example; SQL writes use D1-style row rates',
        rowModel:
          '26 before / 8 after inferred from table and auxiliary-index mutations, not SQLite total_changes or Cloudflare rowsWritten',
        exportRowModel:
          '2 before / 4 after amortized local writes per exported dirty marker; D1 upserts remain below 50M/month',
        excluded: [
          'Helius subscription',
          'failures and retries',
          'abuse',
          'admin traffic',
          'one-time migrations',
          'read/storage overages',
        ],
      },
      cases,
    },
    null,
    2,
  ) + '\n',
);
