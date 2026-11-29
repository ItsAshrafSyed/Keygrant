import { build } from 'esbuild';
import { mkdir, rm } from 'node:fs/promises';
import { parseArgs } from 'node:util';
const { values } = parseArgs({ options: { port: { type: 'string' } } });
const port = Number(values.port);
if (!Number.isInteger(port) || port < 1024 || port > 65535)
  throw new Error('Provide a local browser test port');
const generated = new URL(`./.runtime-${port}.mjs`, import.meta.url);
await mkdir(new URL('./', import.meta.url), { recursive: true });
await build({
  entryPoints: ['tests/runtime-harness.ts'],
  outfile: generated.pathname,
  bundle: true,
  platform: 'node',
  format: 'esm',
  packages: 'external',
  target: 'node22',
});
const { createRuntime } = await import(generated.href);
let runtime;
async function stop() {
  await runtime?.dispose();
  await rm(generated, { force: true });
}
for (const signal of ['SIGINT', 'SIGTERM'])
  process.once(signal, () => {
    void stop().finally(() => process.exit());
  });
try {
  runtime = await createRuntime({
    port,
    host: '127.0.0.1',
    assetsDirectory: 'apps/dashboard/dist',
    adminToken: 'browser-test-admin-'.repeat(4),
    upstreamKey: 'mock-helius-browser-key',
  });
  process.stdout.write('Mocked Cloudflare browser test runtime ready.\n');
} catch (error) {
  await stop();
  throw error;
}
