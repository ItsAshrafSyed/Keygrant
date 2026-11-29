// Measures actual SQL statements/logical SQLite writes, not Cloudflare latency or billing counters.
import { DatabaseSync } from 'node:sqlite';
import { build } from 'esbuild';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { mkdir, rm, readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
const { values } = parseArgs({
  options: { before: { type: 'boolean', default: false } },
});
const root = resolve(new URL('../', import.meta.url).pathname);
const output = resolve(root, 'artifacts/accounting-store.mjs');
await mkdir(resolve(root, 'artifacts'), { recursive: true });
await build({
  ...(values.before
    ? {
        stdin: {
          contents: await readFile(
            resolve(root, '.audit/request-path-before/store.ts.txt'),
            'utf8',
          ),
          resolveDir: resolve(root, 'apps/gateway/src'),
          sourcefile: 'store-before.ts',
          loader: 'ts',
        },
      }
    : { entryPoints: [resolve(root, 'apps/gateway/src/store.ts')] }),
  outfile: output,
  bundle: true,
  platform: 'node',
  format: 'esm',
});
const { ScopeStore } = await import(pathToFileURL(output).href);
const db = new DatabaseSync(':memory:');
let queries = [];
const totalChanges = () =>
  Number(db.prepare('SELECT total_changes() AS n').get().n);
const sql = {
  exec(query, ...args) {
    const before = totalChanges();
    let result = [];
    if (!args.length && !/^\s*(SELECT|PRAGMA)/i.test(query)) db.exec(query);
    else result = db.prepare(query).all(...args);
    queries.push({ query, logicalWrites: totalChanges() - before });
    return result;
  },
};
const atomic = (fn) => {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
};
try {
  const store = new ScopeStore(sql, atomic);
  const settings = { ...store.settings(), rps: 1000, rpcRps: 1000 };
  store.configure(settings);
  store.create(
    {
      name: 'accounting-test',
      description: '',
      methods: ['getBalance'],
      rps: 1000,
      dailyCredits: 10000,
      monthlyCredits: 100000,
      expiresAt: null,
    },
    'dummy-hash',
  );
  const call = { jsonrpc: '2.0', id: 1, method: 'getBalance' };
  const at = Date.parse('2026-11-29T12:00:00Z');
  queries = [];
  const warm = store.admit('dummy-hash', [call], at);
  store.settle(
    warm.id,
    [call],
    { jsonrpc: '2.0', id: 1, result: 42 },
    1,
    0,
    true,
  );
  const coldStart = [...queries];
  queries = [];
  const admitted = store.admit('dummy-hash', [call], at + 1001);
  const admission = [...queries];
  queries = [];
  store.settle(
    admitted.id,
    [call],
    { jsonrpc: '2.0', id: 1, result: 42 },
    1,
    0,
    true,
  );
  const settlement = [...queries];
  const summarize = (rows) => ({
    statements: rows.length,
    logicalRowsWritten: rows.reduce((n, r) => n + r.logicalWrites, 0),
    rateCategoryReads: rows.filter((r) =>
      r.query.startsWith('SELECT COALESCE(SUM(count)'),
    ).length,
  });
  let firstAfterExport = null,
    maximumWindowProbe = null;
  if (!values.before) {
    const snapshots = store.projectionSnapshots();
    store.atomic(() =>
      snapshots.forEach((row) => store.acknowledgeProjection(row)),
    );
    queries = [];
    const next = store.admit('dummy-hash', [call], at + 2002);
    store.settle(
      next.id,
      [call],
      { jsonrpc: '2.0', id: 1, result: 42 },
      1,
      0,
      true,
    );
    firstAfterExport = summarize(queries);
    queries = [];
    for (let i = 0; i < 1000; i++) {
      const r = store.admit('dummy-hash', [call], at + 4003);
      store.settle(
        r.id,
        [call],
        { jsonrpc: '2.0', id: 1, result: 42 },
        1,
        0,
        true,
      );
    }
    maximumWindowProbe = {
      requestsAtSameTimestamp: 1000,
      rows: Array.from(
        db
          .prepare(
            'SELECT scope,length(CAST(data AS BLOB)) AS bytes FROM quota_state',
          )
          .all(),
      ),
    };
  }
  process.stdout.write(
    JSON.stringify(
      {
        scope:
          'Real Node SQLite ledger with one healthy single-call getBalance request; previous rolling-rate rows expired. Excludes Cloudflare index billing, alarms, D1, and network latency.',
        implementation: values.before ? 'before' : 'after',
        admission: summarize(admission),
        settlement: summarize(settlement),
        total: summarize([...admission, ...settlement]),
        coldStart: summarize(coldStart),
        firstAfterExport,
        maximumWindowProbe,
        requestPath: {
          durableObjectRpcCalls: 2,
          upstreamFetches: 1,
          synchronousD1Calls: 0,
        },
        statements: [...admission, ...settlement],
      },
      null,
      2,
    ) + '\n',
  );
} finally {
  db.close();
  await rm(output, { force: true });
}
