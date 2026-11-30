// Runs against the installed official SDK and built server, with no Helius credentials or network.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';
const directory = await mkdtemp(join(tmpdir(), 'keygrant-mcp-protocol-'));
async function connect(allowWrite = false, authorize = false) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [
      new URL('./dist/index.js', import.meta.url).pathname,
      '--directory',
      directory,
      ...(allowWrite ? ['--allow-write'] : []),
    ],
    stderr: 'pipe',
  });
  const client = new Client(
    { name: 'keygrant-integration-test', version: '0.1.0' },
    { capabilities: authorize ? { elicitation: {} } : {} },
  );
  if (authorize)
    client.setRequestHandler(ElicitRequestSchema, async () => ({
      action: 'accept',
      content: { approved: true },
    }));
  await client.connect(transport);
  return client;
}
try {
  const client = await connect();
  try {
    assert.equal(client.getServerVersion()?.name, 'keygrant');
    const { tools } = await client.listTools();
    for (const name of [
      'get_documentation',
      'initialize_configuration',
      'validate_configuration',
      'deploy',
      'configure_upstream',
      'create_credential',
      'list_credentials',
      'update_credential',
      'rotate_credential',
      'revoke_credential',
      'get_usage',
      'get_audit_logs',
      'check_health',
    ])
      assert.ok(
        tools.some((tool) => tool.name === name),
        name,
      );
    assert.notEqual(
      (await client.callTool({ name: 'get_documentation', arguments: {} }))
        .isError,
      true,
    );
    assert.equal(
      (
        await client.callTool({
          name: 'deploy',
          arguments: { confirmation: 'I authorize this operation' },
        })
      ).isError,
      true,
    );
  } finally {
    await client.close();
  }
  const input = {
    url: 'https://scope.example.com',
    project: join(directory, 'project'),
    confirmation: 'I authorize this operation',
  };
  const unsupported = await connect(true);
  try {
    assert.equal(
      (
        await unsupported.callTool({
          name: 'initialize_configuration',
          arguments: input,
        })
      ).isError,
      true,
    );
    await assert.rejects(stat(join(directory, '.keygrant')));
  } finally {
    await unsupported.close();
  }
  const authorized = await connect(true, true);
  try {
    const result = await authorized.callTool({
      name: 'initialize_configuration',
      arguments: input,
    });
    assert.notEqual(result.isError, true);
    const token = (
      await readFile(join(directory, '.keygrant/admin-token'), 'utf8')
    ).trim();
    assert.ok(!JSON.stringify(result).includes(token));
  } finally {
    await authorized.close();
  }
  process.stdout.write(
    'Official SDK stdio protocol and write authorization integration passed.\n',
  );
} finally {
  await rm(directory, { recursive: true, force: true });
}
