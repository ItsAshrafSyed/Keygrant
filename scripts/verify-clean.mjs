import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { access, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
const execute = promisify(execFile);
const source = resolve(new URL('../', import.meta.url).pathname);
await access(join(source, 'pnpm-lock.yaml'));
await access(join(source, 'licenses/helius-rpc-proxy.LICENSE'));
await execute('git', ['rev-parse', '--verify', 'HEAD'], { cwd: source });
const temp = await mkdtemp(join(tmpdir(), 'rpc-scope-clean-'));
try {
  const checkout = join(temp, 'checkout');
  await execute('git', ['clone', '--no-local', source, checkout]);
  for (const args of [
    ['install', '--frozen-lockfile'],
    ['typecheck'],
    ['lint'],
    ['format:check'],
    ['test'],
    ['test:dashboard'],
    ['build'],
    ['test:cli'],
    ['test:mcp'],
    ['test:runtime'],
    ['test:journey'],
    ['test:release'],
  ]) {
    const result = await execute('pnpm', args, {
      cwd: checkout,
      maxBuffer: 10 * 1024 * 1024,
      env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
    });
    process.stdout.write(result.stdout);
    process.stderr.write(result.stderr);
  }
  process.stdout.write(
    'Clean committed checkout installation, build, and validation passed.\n',
  );
} finally {
  await rm(temp, { recursive: true, force: true });
}
