// Real CLI and official-SDK management calls against local workerd; upstream is mocked.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';
const execute = promisify(execFile);
const root = resolve(new URL('../../', import.meta.url).pathname);
const harnessFile = join(root, 'artifacts/runtime-harness.mjs');
await build({
  entryPoints: [join(root, 'tests/runtime-harness.ts')],
  outfile: harnessFile,
  bundle: true,
  packages: 'external',
  format: 'esm',
  platform: 'node',
});
const { createRuntime, TEST_ADMIN, TEST_SETTINGS } = await import(
  pathToFileURL(harnessFile).href
);
const runtime = await createRuntime({ port: 0, host: '127.0.0.1' });
const directory = await mkdtemp(join(tmpdir(), 'rpc-scope-journey-'));
let client;
try {
  const origin = (await runtime.mf.ready).origin;
  const adminFile = join(directory, 'input-admin');
  await writeFile(adminFile, TEST_ADMIN, { mode: 0o600 });
  const cli = async (...args) => {
    const result = await execute(
      process.execPath,
      [
        join(root, 'packages/cli/dist/index.js'),
        ...args,
        '--directory',
        directory,
        '--json',
      ],
      { cwd: root },
    );
    assert(!result.stdout.includes(TEST_ADMIN));
    assert(!result.stderr.includes(TEST_ADMIN));
    return JSON.parse(result.stdout);
  };
  await cli(
    'init',
    '--project',
    join(directory, 'project'),
    '--url',
    origin,
    '--admin-file',
    adminFile,
  );
  await fetch(origin + '/api/settings', {
    method: 'PUT',
    headers: {
      Authorization: 'Bearer ' + TEST_ADMIN,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(TEST_SETTINGS),
  }).then(async (r) => assert.equal(r.status, 200, await r.text()));
  const issued = await cli(
    'keys',
    'create',
    '--name',
    'cli-key',
    '--role',
    'custom',
    '--methods',
    'getBalance',
    '--daily-credits',
    '100',
    '--rps',
    '100',
  );
  const first = JSON.parse(await readFile(issued.credentialFile, 'utf8'));
  assert(!JSON.stringify(issued).includes(first.secret));
  const rpc = async (secret, method = 'getBalance') =>
    fetch(origin + '/', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + secret,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 'journey', method }),
    });
  assert.equal((await rpc(first.secret)).status, 200);
  assert.equal((await rpc(first.secret, 'sendTransaction')).status, 403);
  assert((await cli('keys', 'list')).some((k) => k.id === issued.id));
  assert.equal((await cli('usage', '--key', 'cli-key')).dailyUsed, 1);
  const rotated = await cli('keys', 'rotate', 'cli-key', '--yes');
  const second = JSON.parse(await readFile(rotated.credentialFile, 'utf8'));
  assert.equal((await rpc(first.secret)).status, 401);
  assert.equal((await rpc(second.secret)).status, 200);
  await cli('keys', 'revoke', 'cli-key', '--yes');
  assert.equal((await rpc(second.secret)).status, 401);
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [
      join(root, 'packages/mcp/dist/index.js'),
      '--directory',
      directory,
      '--allow-write',
    ],
    stderr: 'pipe',
  });
  client = new Client(
    { name: 'rpc-scope-real-journey', version: '0.1.0' },
    { capabilities: { elicitation: {} } },
  );
  client.setRequestHandler(ElicitRequestSchema, async () => ({
    action: 'accept',
    content: { approved: true },
  }));
  await client.connect(transport);
  const tool = async (name, args = {}) => {
    const result = await client.callTool({ name, arguments: args });
    assert.notEqual(result.isError, true, JSON.stringify(result));
    assert(!JSON.stringify(result).includes(TEST_ADMIN));
    return JSON.parse(result.content[0].text);
  };
  assert.equal((await tool('check_health')).ok, true);
  const policy = {
    name: 'mcp-key',
    description: '',
    methods: ['getBalance'],
    rps: 100,
    dailyCredits: 100,
    monthlyCredits: null,
    expiresAt: null,
  };
  const mcpIssued = await tool('create_credential', {
    policy,
    confirmation: 'I authorize this operation',
  });
  const mcpFirst = JSON.parse(await readFile(mcpIssued.credentialFile, 'utf8'));
  assert(!JSON.stringify(mcpIssued).includes(mcpFirst.secret));
  assert.equal((await rpc(mcpFirst.secret)).status, 200);
  assert.equal((await rpc(mcpFirst.secret, 'sendTransaction')).status, 403);
  await tool('update_credential', {
    key: 'mcp-key',
    policy: { ...policy, dailyCredits: 50 },
    confirmation: 'I authorize this operation',
  });
  assert(
    (await tool('list_credentials')).some(
      (k) => k.id === mcpIssued.id && k.policy.dailyCredits === 50,
    ),
  );
  assert.equal((await tool('get_usage', { key: 'mcp-key' })).dailyUsed, 1);
  const mcpRotated = await tool('rotate_credential', {
    key: 'mcp-key',
    confirmation: 'I authorize this operation',
  });
  const mcpSecond = JSON.parse(
    await readFile(mcpRotated.credentialFile, 'utf8'),
  );
  assert(!JSON.stringify(mcpRotated).includes(mcpSecond.secret));
  assert.equal((await rpc(mcpFirst.secret)).status, 401);
  assert.equal((await rpc(mcpSecond.secret)).status, 200);
  await tool('revoke_credential', {
    key: 'mcp-key',
    confirmation: 'I authorize this operation',
  });
  assert.equal((await rpc(mcpSecond.secret)).status, 401);
  assert(
    (await tool('get_audit_logs')).some(
      (row) => row.action === 'credential.revoke',
    ),
  );
  process.stdout.write(
    'Real local Cloudflare runtime, CLI, and official SDK MCP management journey passed. No remote deployments or real credentials used.\n',
  );
} finally {
  await client?.close();
  await runtime.mf.dispose();
  await rm(directory, { recursive: true, force: true });
}
