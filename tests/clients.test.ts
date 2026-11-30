import {
  mkdtemp,
  mkdir,
  readFile,
  stat,
  chmod,
  writeFile,
  rm,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import {
  deploymentUrl,
  deliverCredential,
  initialize,
  loadConfig,
  ManagementClient,
  readProtectedFile,
  writeProtectedFile,
} from '../packages/cli/src/client';
import {
  CONFIRMATION,
  createActions,
  requireWriteAuthorization,
} from '../packages/mcp/src/actions';
import {
  credentialSchema,
  newSecret,
  policySchema,
} from '../packages/core/src/index';
const directories: string[] = [];
async function temporary() {
  const dir = await mkdtemp(join(tmpdir(), 'keygrant-clients-'));
  directories.push(dir);
  return dir;
}
afterEach(async () => {
  vi.unstubAllGlobals();
  for (const dir of directories.splice(0))
    await rm(dir, { recursive: true, force: true });
});
it('rejects unsafe remote URLs and permits HTTPS and local development', () => {
  expect(deploymentUrl('https://scope.example.com')).toBe(
    'https://scope.example.com',
  );
  expect(deploymentUrl('http://localhost:8787')).toBe('http://localhost:8787');
  for (const url of [
    'http://example.com',
    'https://name:password@example.com',
    'https://example.com/?api-key=secret',
    'https://example.com/dashboard',
    'file:///tmp/key',
  ])
    expect(() => deploymentUrl(url)).toThrow();
});
it('creates owner-only configuration and refuses to overwrite it', async () => {
  const dir = await temporary();
  const result = await initialize({
    directory: dir,
    url: 'https://scope.example.com',
    project: process.cwd(),
  });
  expect(result).not.toHaveProperty('adminToken');
  expect((await stat(result.adminTokenFile)).mode & 0o777).toBe(0o600);
  expect((await loadConfig(dir)).url).toBe('https://scope.example.com');
  expect((await readProtectedFile(result.adminTokenFile)).trim()).toHaveLength(
    64,
  );
  await expect(
    initialize({
      directory: dir,
      url: 'https://scope.example.com',
      project: process.cwd(),
    }),
  ).rejects.toThrow();
});
it('rejects world-readable secret files and preserves existing contents', async () => {
  const dir = await temporary();
  const path = join(dir, 'secret');
  await writeFile(path, 'secret', { mode: 0o644 });
  await chmod(path, 0o644);
  await expect(readProtectedFile(path)).rejects.toThrow('owner-readable');
  await expect(writeProtectedFile(path, 'replacement')).rejects.toThrow();
  expect(await readFile(path, 'utf8')).toBe('secret');
});
it('calls same admin API without putting its token in the URL and never retries', async () => {
  const fetcher = vi.fn<typeof fetch>(async () => Response.json([]));
  const client = new ManagementClient(
    { url: 'https://scope.example.com', project: process.cwd() },
    'a'.repeat(64),
    fetcher,
  );
  expect(await client.keys()).toEqual([]);
  expect(fetcher).toHaveBeenCalledTimes(1);
  const [url, init] = fetcher.mock.calls[0];
  expect(url).toBe('https://scope.example.com/api/keys');
  expect(init?.headers).toHaveProperty(
    'Authorization',
    'Bearer ' + 'a'.repeat(64),
  );
});
it('returns safe API failure text without reflecting credentials, URLs, or upstream errors', async () => {
  const secret = 'private-upstream-key';
  const client = new ManagementClient(
    { url: 'https://scope.example.com', project: process.cwd() },
    secret,
    async () => {
      throw new Error('URL https://scope.example.com/?api-key=' + secret);
    },
  );
  await expect(client.keys()).rejects.toThrow('Management API unavailable');
});
it('delivers credentials only to exclusive owner-readable files', async () => {
  const dir = await temporary();
  const secret = newSecret();
  const key = credentialSchema.parse({
    id: crypto.randomUUID(),
    policy: policySchema.parse({
      name: 'frontend',
      methods: ['getBalance'],
      rps: 1,
      dailyCredits: 100,
    }),
    status: 'active',
    createdAt: new Date().toISOString(),
    lastUsedAt: null,
  });
  const result = await deliverCredential(
    { key, secret },
    { url: 'https://scope.example.com', project: process.cwd() },
    dir,
  );
  expect(JSON.stringify(result)).not.toContain(secret);
  const file = JSON.parse(await readProtectedFile(result.credentialFile));
  expect(file.secret).toBe(secret);
  expect(file.mainnet).toBe('https://scope.example.com/?api-key=' + secret);
  expect((await stat(result.credentialFile)).mode & 0o777).toBe(0o600);
});
it('MCP enforces read-only mode before reading config or executing a write', async () => {
  const actions = createActions('/nonexistent', false);
  await expect(
    actions.write({ operation: 'deploy', confirmation: CONFIRMATION }),
  ).rejects.toThrow('read-only');
  expect(() =>
    requireWriteAuthorization(true, { operation: 'deploy' }),
  ).toThrow('explicit user authorization');
  expect(() =>
    requireWriteAuthorization(true, {
      operation: 'configure_upstream',
      secret: 'raw-secret',
      confirmation: CONFIRMATION,
    }),
  ).toThrow();
  expect(
    requireWriteAuthorization(true, {
      operation: 'deploy',
      confirmation: CONFIRMATION,
    }),
  ).toEqual({ operation: 'deploy', confirmation: CONFIRMATION });
});
it('MCP documentation is available without credentials or network', async () => {
  expect(
    await createActions('/nonexistent').read('documentation'),
  ).toHaveProperty('documentation');
});
it('CLI and MCP create/list/rotate share one deployment client and MCP responses never contain raw credentials', async () => {
  const dir = await temporary();
  await initialize({
    directory: dir,
    url: 'https://scope.example.com',
    project: process.cwd(),
  });
  const policy = policySchema.parse({
    name: 'backend',
    methods: ['getBalance'],
    rps: 2,
    monthlyCredits: 100,
  });
  const key = credentialSchema.parse({
    id: crypto.randomUUID(),
    policy,
    status: 'active',
    createdAt: new Date().toISOString(),
    lastUsedAt: null,
  });
  const first = newSecret(),
    second = newSecret();
  let issued = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      if (init.method === 'GET') return Response.json([key]);
      return Response.json({ key, secret: issued++ ? second : first });
    }),
  );
  const actions = createActions(dir, true);
  const created = await actions.write({
    operation: 'create_credential',
    policy,
    confirmation: CONFIRMATION,
  });
  expect(JSON.stringify(created)).not.toContain(first);
  expect(await actions.read('list_credentials')).toEqual([key]);
  const rotated = await actions.write({
    operation: 'rotate_credential',
    key: key.id,
    confirmation: CONFIRMATION,
  });
  expect(JSON.stringify(rotated)).not.toContain(second);
  expect(JSON.stringify(rotated)).not.toContain(first);
});
it('protects local secrets from accidental git commits outside this repository', async () => {
  const dir = await temporary();
  await initialize({
    directory: dir,
    url: 'https://scope.example.com',
    project: process.cwd(),
  });
  expect(await readFile(join(dir, '.keygrant', '.gitignore'), 'utf8')).toBe(
    '*\n',
  );
});

it('initializes Keygrant state separately from legacy local credentials', async () => {
  const dir = await temporary();
  const legacy = join(dir, '.rpc-scope');
  await mkdir(legacy, { mode: 0o700 });
  await writeFile(join(legacy, 'admin-token'), 'legacy-test-token', {
    mode: 0o600,
  });
  await expect(loadConfig(dir)).rejects.toThrow();
  const result = await initialize({
    directory: dir,
    url: 'https://keygrant.example.com',
    project: process.cwd(),
  });
  expect(result.configPath).toBe(join(dir, '.keygrant', 'config.json'));
  expect(await readFile(join(legacy, 'admin-token'), 'utf8')).toBe(
    'legacy-test-token',
  );
  expect((await loadConfig(dir)).url).toBe('https://keygrant.example.com');
});
