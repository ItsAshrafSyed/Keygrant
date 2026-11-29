import { build } from 'esbuild';
import { chmod, cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
const here = new URL('./', import.meta.url);
const repository = new URL('../../', here);
await build({
  entryPoints: [new URL('./src/index.ts', here).pathname],
  outfile: new URL('./dist/index.js', here).pathname,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  banner: { js: '#!/usr/bin/env node' },
});
await build({
  entryPoints: [new URL('./src/client.ts', here).pathname],
  outfile: new URL('./dist/client.js', here).pathname,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
});
await chmod(new URL('./dist/index.js', here), 0o755);
const template = new URL('./template/', here);
await rm(template, { recursive: true, force: true });
await mkdir(new URL('./apps/gateway/', template), { recursive: true });
await build({
  entryPoints: [new URL('./apps/gateway/src/index.ts', repository).pathname],
  outfile: new URL('./apps/gateway/worker.js', template).pathname,
  bundle: true,
  platform: 'browser',
  format: 'esm',
  target: 'es2022',
  external: ['cloudflare:workers'],
  loader: { '.sql': 'text' },
});
const config = JSON.parse(
  await readFile(new URL('./wrangler.json', repository), 'utf8'),
);
config.main = 'apps/gateway/worker.js';
config.assets.directory = 'apps/dashboard/public';
await writeFile(
  new URL('./wrangler.json', template),
  JSON.stringify(config, null, 2) + '\n',
);
await cp(
  new URL('./apps/dashboard/dist/', repository),
  new URL('./apps/dashboard/public/', template),
  { recursive: true },
);
await cp(
  new URL('./apps/gateway/migrations/', repository),
  new URL('./apps/gateway/migrations/', template),
  { recursive: true },
);
await cp(new URL('./LICENSE', repository), new URL('./LICENSE', template));
await cp(
  new URL('./THIRD_PARTY_NOTICES.md', repository),
  new URL('./THIRD_PARTY_NOTICES.md', template),
);
await cp(new URL('./LICENSE', repository), new URL('./LICENSE', here));
await cp(
  new URL('./THIRD_PARTY_NOTICES.md', repository),
  new URL('./THIRD_PARTY_NOTICES.md', here),
);
await cp(
  new URL('./.gitignore', repository),
  new URL('./.gitignore', template),
);

try {
  await cp(new URL('./licenses/', repository), new URL('./licenses/', here), {
    recursive: true,
  });
  await cp(
    new URL('./licenses/', repository),
    new URL('./licenses/', template),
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
