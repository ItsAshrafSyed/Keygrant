import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { z } from 'zod';
import worker from '../wrangler.json';
import staging from '../wrangler.staging.json';

it('keeps Worker compatibility dates within the pinned local runtime release', async () => {
  const miniflare = z
    .object({ dependencies: z.object({ workerd: z.string() }) })
    .parse(
      JSON.parse(
        await readFile(
          new URL('../node_modules/miniflare/package.json', import.meta.url),
          'utf8',
        ),
      ),
    );
  const version = /^1\.(\d{4})(\d{2})(\d{2})\./.exec(
    miniflare.dependencies.workerd,
  );
  expect(
    version,
    'Miniflare must pin a recognizable workerd release',
  ).not.toBeNull();
  if (!version) throw new Error('Unknown pinned workerd version');
  const release = `${version[1]}-${version[2]}-${version[3]}`;
  expect(
    worker.compatibility_date <= release,
    `Worker date ${worker.compatibility_date} exceeds workerd release ${release}`,
  ).toBe(true);
  expect(staging.compatibility_date).toBe(worker.compatibility_date);
});

it('uses fresh Keygrant resource names without changing the quota class or migration', () => {
  expect(worker.name).toBe('keygrant');
  expect(worker.d1_databases[0].database_name).toBe('keygrant');
  expect(staging.name).toBe('keygrant-staging');
  expect(staging.d1_databases[0].database_name).toBe('keygrant-staging');
  expect(worker.durable_objects.bindings).toEqual([
    { name: 'SCOPE', class_name: 'ScopeCoordinator' },
  ]);
  expect(worker.migrations).toEqual([
    { tag: 'v1', new_sqlite_classes: ['ScopeCoordinator'] },
  ]);
});
