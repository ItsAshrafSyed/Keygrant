import { z } from 'zod';
import { policySchema, settingsSchema } from '../../core/src/index';
import {
  configureUpstream,
  deliverCredential,
  deployLocal,
  initialize,
  loadConfig,
  ManagementClient,
  validateProject,
} from '../../cli/src/client';

export const CONFIRMATION = 'I authorize this operation';
export const rpcScopeDocumentation = `RPC Scope is a self-hosted Helius gateway. All management calls target the deployment in your protected local .rpc-scope/config.json. Upstream Helius credentials are Worker Secrets. Credentials are issued to owner-only local files, never returned through MCP. Run rpc-scope init to initialize, deploy with explicit authorization, configure your Helius key from a protected local file, and set global settings before sharing scoped RPC URLs. Supported HTTP paths are / for mainnet and /devnet. WebSockets, arbitrary REST, streaming, caches, failover, and other providers are unsupported. Estimated credits are not authoritative Helius billing. Retried transactions can be resubmitted by clients; this gateway never retries.`;
export const writeInput = z.discriminatedUnion('operation', [
  z
    .object({
      operation: z.literal('initialize'),
      url: z.string(),
      project: z.string(),
      confirmation: z.literal(CONFIRMATION),
    })
    .strict(),
  z
    .object({
      operation: z.literal('deploy'),
      confirmation: z.literal(CONFIRMATION),
    })
    .strict(),
  z
    .object({
      operation: z.literal('configure_upstream'),
      secretFile: z.string(),
      confirmation: z.literal(CONFIRMATION),
    })
    .strict(),
  z
    .object({
      operation: z.literal('create_credential'),
      policy: policySchema,
      confirmation: z.literal(CONFIRMATION),
    })
    .strict(),
  z
    .object({
      operation: z.literal('update_credential'),
      key: z.string(),
      policy: policySchema,
      confirmation: z.literal(CONFIRMATION),
    })
    .strict(),
  z
    .object({
      operation: z.literal('rotate_credential'),
      key: z.string(),
      confirmation: z.literal(CONFIRMATION),
    })
    .strict(),
  z
    .object({
      operation: z.literal('revoke_credential'),
      key: z.string(),
      confirmation: z.literal(CONFIRMATION),
    })
    .strict(),
  z
    .object({
      operation: z.literal('update_settings'),
      settings: settingsSchema,
      confirmation: z.literal(CONFIRMATION),
    })
    .strict(),
]);
export type WriteInput = z.infer<typeof writeInput>;
export function requireWriteAuthorization(
  allowWrite: boolean,
  input: unknown,
): WriteInput {
  if (!allowWrite)
    throw new Error(
      'MCP is read-only. The operator must restart with --allow-write before privileged operations.',
    );
  const parsed = writeInput.safeParse(input);
  if (!parsed.success)
    throw new Error(
      'Privileged operation needs validated input and explicit user authorization.',
    );
  return parsed.data;
}
export function createActions(directory: string, allowWrite = false) {
  return {
    async read(
      operation:
        | 'documentation'
        | 'validate'
        | 'list_credentials'
        | 'usage'
        | 'audit'
        | 'health',
      key?: string,
    ): Promise<unknown> {
      if (operation === 'documentation')
        return { documentation: rpcScopeDocumentation };
      if (operation === 'validate') {
        const config = await loadConfig(directory);
        await validateProject(config.project);
        return { valid: true, url: config.url, project: config.project };
      }
      const client = await ManagementClient.local(directory);
      switch (operation) {
        case 'list_credentials':
          return client.keys();
        case 'usage': {
          const credential = key ? await client.resolveKey(key) : undefined;
          return client.call(
            '/api/usage' +
              (credential ? '?key=' + encodeURIComponent(credential.id) : ''),
          );
        }
        case 'audit':
          return client.call('/api/audit');
        case 'health':
          return client.call('/api/status');
      }
    },
    async write(input: unknown): Promise<unknown> {
      const operation = requireWriteAuthorization(allowWrite, input);
      if (operation.operation === 'initialize')
        return initialize({
          directory,
          url: operation.url,
          project: operation.project,
        });
      if (operation.operation === 'deploy') return deployLocal(directory);
      if (operation.operation === 'configure_upstream')
        return configureUpstream({
          directory,
          secretFile: operation.secretFile,
        });
      const client = await ManagementClient.local(directory);
      if (operation.operation === 'create_credential')
        return deliverCredential(
          await client.create(operation.policy),
          client.config,
          directory,
        );
      if (operation.operation === 'update_settings')
        return client.call('/api/settings', 'PUT', operation.settings);
      const key = await client.resolveKey(operation.key);
      switch (operation.operation) {
        case 'update_credential':
          return client.update(key.id, operation.policy);
        case 'rotate_credential':
          return deliverCredential(
            await client.rotate(key.id),
            client.config,
            directory,
          );
        case 'revoke_credential':
          return client.revoke(key.id);
      }
    },
  };
}
