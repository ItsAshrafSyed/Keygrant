import { access, readFile } from 'node:fs/promises';
const required = ['licenses/helius-rpc-proxy.LICENSE', 'pnpm-lock.yaml'];
let failed = false;
for (const path of required) {
  try {
    await access(new URL('../' + path, import.meta.url));
  } catch {
    process.stderr.write('Release blocked: missing ' + path + '\n');
    failed = true;
  }
}
if (!failed) {
  const text = await readFile(
    new URL('../licenses/helius-rpc-proxy.LICENSE', import.meta.url),
    'utf8',
  );
  if (
    !text.includes('Permission is hereby granted') ||
    !text.includes('Copyright')
  ) {
    process.stderr.write(
      'Release blocked: incomplete upstream license notice\n',
    );
    failed = true;
  }
}
if (failed) process.exitCode = 1;
