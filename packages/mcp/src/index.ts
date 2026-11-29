import { parseArgs } from 'node:util';
import { resolve } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { policySchema, settingsSchema } from '../../core/src/index';
import { loadConfig } from '../../cli/src/client';
import {
  CONFIRMATION,
  createActions,
  requireWriteAuthorization,
} from './actions';

async function main() {
  const { values } = parseArgs({
    strict: true,
    options: {
      'allow-write': { type: 'boolean', default: false },
      directory: { type: 'string' },
    },
  });
  const directory = resolve(values.directory ?? process.cwd());
  const actions = createActions(directory, values['allow-write']);
  const server = new McpServer({ name: 'rpc-scope', version: '0.1.0' });
  const approveWrite = async (input: unknown): Promise<unknown> => {
    const operation = requireWriteAuthorization(
      values['allow-write'] ?? false,
      input,
    );
    const target =
      operation.operation === 'initialize'
        ? { url: operation.url, project: operation.project }
        : await loadConfig(directory);
    const details = {
      operation: operation.operation,
      deployment: target.url,
      project: target.project,
      ...('key' in operation ? { key: operation.key } : {}),
      ...('policy' in operation
        ? {
            policy: {
              name: operation.policy.name,
              methods: operation.policy.methods,
              rps: operation.policy.rps,
              dailyCredits: operation.policy.dailyCredits,
              monthlyCredits: operation.policy.monthlyCredits,
              expiresAt: operation.policy.expiresAt,
            },
          }
        : {}),
      ...('settings' in operation ? { settings: operation.settings } : {}),
      ...('secretFile' in operation
        ? { secretFile: operation.secretFile }
        : {}),
    };
    const reply = await server.server.elicitInput({
      message: 'Authorize this RPC Scope operation: ' + JSON.stringify(details),
      requestedSchema: {
        type: 'object',
        properties: {
          approved: { type: 'boolean', title: 'Authorize this operation' },
        },
        required: ['approved'],
      },
    });
    if (reply.action !== 'accept' || reply.content?.approved !== true)
      throw new Error('User authorization was not granted');
    return actions.write(operation);
  };
  const result = (value: unknown) => ({
    content: [{ type: 'text' as const, text: JSON.stringify(value) }],
  });
  const safe = async (fn: () => Promise<unknown>) => {
    try {
      return result(await fn());
    } catch {
      return {
        ...result({
          error:
            'Operation failed. Check local configuration, permissions, authorization, and deployment health.',
        }),
        isError: true,
      };
    }
  };
  for (const [name, operation, description] of [
    [
      'get_documentation',
      'documentation',
      'Read RPC Scope setup, security, and credit accounting documentation.',
    ],
    [
      'validate_configuration',
      'validate',
      'Validate protected local configuration and project paths.',
    ],
    [
      'list_credentials',
      'list_credentials',
      'List scoped credential metadata without secrets.',
    ],
    ['get_audit_logs', 'audit', 'Read administrator action audit logs.'],
    [
      'check_health',
      'health',
      'Check the configured deployment and upstream setup status.',
    ],
  ] as const) {
    server.registerTool(
      name,
      {
        description,
        inputSchema: {},
        annotations: { readOnlyHint: true, destructiveHint: false },
      },
      () => safe(() => actions.read(operation)),
    );
  }
  server.registerTool(
    'get_usage',
    {
      description: 'Read estimated usage for the deployment or one credential.',
      inputSchema: { key: z.string().optional() },
      annotations: { readOnlyHint: true, destructiveHint: false },
    },
    ({ key }: { key?: string }) => safe(() => actions.read('usage', key)),
  );
  const confirmation = z
    .literal(CONFIRMATION)
    .describe(
      'Provide only after obtaining explicit user authorization for this operation.',
    );
  const privileged =
    ' Requires the local --allow-write option and explicit user authorization. Generated credentials are delivered to owner-only local files.';
  server.registerTool(
    'initialize_configuration',
    {
      description:
        'Initialize protected local configuration and administrator token.' +
        privileged,
      inputSchema: { url: z.string(), project: z.string(), confirmation },
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    (input: Record<string, unknown>) =>
      safe(() => approveWrite({ operation: 'initialize', ...input })),
  );
  server.registerTool(
    'deploy',
    {
      description:
        'Deploy the selected local RPC Scope project to the user Cloudflare account.' +
        privileged,
      inputSchema: { confirmation },
      annotations: { readOnlyHint: false, destructiveHint: true },
    },
    (input: Record<string, unknown>) =>
      safe(() => approveWrite({ operation: 'deploy', ...input })),
  );
  server.registerTool(
    'configure_upstream',
    {
      description:
        'Read a Helius key from an owner-only local file and provision Worker Secrets. Never pass a raw key through MCP.' +
        privileged,
      inputSchema: { secretFile: z.string(), confirmation },
      annotations: { readOnlyHint: false, destructiveHint: true },
    },
    (input: Record<string, unknown>) =>
      safe(() => approveWrite({ operation: 'configure_upstream', ...input })),
  );
  server.registerTool(
    'create_credential',
    {
      description:
        'Create a scoped credential with a complete policy.' + privileged,
      inputSchema: { policy: policySchema, confirmation },
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    (input: Record<string, unknown>) =>
      safe(() => approveWrite({ operation: 'create_credential', ...input })),
  );
  server.registerTool(
    'update_credential',
    {
      description:
        'Replace a credential permissions and budgets with a validated policy.' +
        privileged,
      inputSchema: { key: z.string(), policy: policySchema, confirmation },
      annotations: { readOnlyHint: false, destructiveHint: true },
    },
    (input: Record<string, unknown>) =>
      safe(() => approveWrite({ operation: 'update_credential', ...input })),
  );
  for (const operation of ['rotate_credential', 'revoke_credential'] as const) {
    server.registerTool(
      operation,
      {
        description: operation.replaceAll('_', ' ') + '.' + privileged,
        inputSchema: { key: z.string(), confirmation },
        annotations: { readOnlyHint: false, destructiveHint: true },
      },
      (input: Record<string, unknown>) =>
        safe(() => approveWrite({ operation, ...input })),
    );
  }
  server.registerTool(
    'update_settings',
    {
      description:
        'Replace deployment-wide budgets, rates, and billing day.' + privileged,
      inputSchema: { settings: settingsSchema, confirmation },
      annotations: { readOnlyHint: false, destructiveHint: true },
    },
    (input: Record<string, unknown>) =>
      safe(() => approveWrite({ operation: 'update_settings', ...input })),
  );
  await server.connect(new StdioServerTransport());
}
main().catch(() => {
  process.stderr.write(
    'RPC Scope MCP failed to start. Check installation and local configuration.\n',
  );
  process.exitCode = 1;
});
