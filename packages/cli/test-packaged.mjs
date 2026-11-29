// Exercises the distributable CLI rather than importing source helpers.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
  mkdir,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const execute = promisify(execFile);
const directory = await mkdtemp(join(tmpdir(), 'rpc-scope-packaged-'));
try {
  const packed = await execute(
    'npm',
    ['pack', '--ignore-scripts', '--pack-destination', directory, '--json'],
    {
      cwd: new URL('./', import.meta.url).pathname,
      env: { ...process.env, npm_config_cache: join(directory, 'npm-cache') },
    },
  );
  const packageFile = JSON.parse(packed.stdout)[0].filename;
  const extracted = join(directory, 'extracted');
  await mkdir(extracted);
  await execute('tar', ['-xzf', join(directory, packageFile), '-C', extracted]);
  const input = join(directory, 'administrator-input');
  const token = crypto.randomUUID() + crypto.randomUUID();
  await writeFile(input, token, { mode: 0o600 });
  const project = join(directory, 'project');
  const result = await execute(process.execPath, [
    join(extracted, 'package/dist/index.js'),
    'init',
    '--directory',
    project,
    '--project',
    project,
    '--url',
    'https://scope.example.com',
    '--admin-file',
    input,
    '--json',
  ]);
  assert.ok(!result.stdout.includes(token));
  assert.ok(!result.stderr.includes(token));
  const output = JSON.parse(result.stdout);
  assert.equal((await stat(output.adminTokenFile)).mode & 0o777, 0o600);
  assert.ok(
    (await readFile(join(project, 'apps/gateway/worker.js'), 'utf8')).includes(
      'ScopeCoordinator',
    ),
  );
  assert.ok(
    (
      await readFile(join(project, 'apps/dashboard/public/index.html'), 'utf8')
    ).includes('/dashboard/'),
  );
  const config = JSON.parse(
    await readFile(join(project, 'wrangler.json'), 'utf8'),
  );
  assert.equal(config.main, 'apps/gateway/worker.js');
  assert.equal(config.assets.directory, 'apps/dashboard/public');
  assert.equal(
    await readFile(join(project, '.rpc-scope/.gitignore'), 'utf8'),
    '*\n',
  );
  assert.equal(config.observability.enabled, false);
  process.stdout.write('Packaged CLI initialization passed.\n');
} finally {
  await rm(directory, { recursive: true, force: true });
}
