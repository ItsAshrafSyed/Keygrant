import { build } from 'esbuild';
import { chmod, cp, rm } from 'node:fs/promises';
await build({
  entryPoints: [new URL('./src/index.ts', import.meta.url).pathname],
  outfile: new URL('./dist/index.js', import.meta.url).pathname,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  external: ['@modelcontextprotocol/sdk/*'],
  banner: { js: '#!/usr/bin/env node' },
});
await chmod(new URL('./dist/index.js', import.meta.url), 0o755);

await rm(new URL('./template/', import.meta.url), {
  recursive: true,
  force: true,
});
await cp(
  new URL('../cli/template/', import.meta.url),
  new URL('./template/', import.meta.url),
  { recursive: true },
);
await cp(
  new URL('../../LICENSE', import.meta.url),
  new URL('./LICENSE', import.meta.url),
);
await cp(
  new URL('../../THIRD_PARTY_NOTICES.md', import.meta.url),
  new URL('./THIRD_PARTY_NOTICES.md', import.meta.url),
);

try {
  await cp(
    new URL('../../licenses/', import.meta.url),
    new URL('./licenses/', import.meta.url),
    { recursive: true },
  );
} catch (error) {
  if (
    !error ||
    typeof error !== 'object' ||
    !('code' in error) ||
    error.code !== 'ENOENT'
  )
    throw error;
}
