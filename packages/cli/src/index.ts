import { parseArgs } from 'node:util';
import { createInterface } from 'node:readline/promises';
import { stdin, stderr, stdout } from 'node:process';
import { resolve } from 'node:path';
import { ROLES, policySchema } from '../../core/src/index';
import {
  configureUpstream,
  deliverCredential,
  deployLocal,
  initialize,
  loadConfig,
  ManagementClient,
  readPolicyFile,
  readProtectedFile,
  readSettingsFile,
  validateProject,
} from './client';

const usage = `rpc-scope init [--url https://rpc.example.com] [--project path] [--admin-file path]
rpc-scope deploy --yes
rpc-scope configure upstream --secret-file path --yes
rpc-scope keys create --name frontend --role read-only --credits 250000 --rps 10 --expires 30d
rpc-scope keys list
rpc-scope keys update NAME --policy-file policy.json
rpc-scope keys rotate NAME --yes
rpc-scope keys revoke NAME --yes
rpc-scope usage [--key NAME]
rpc-scope status | doctor | audit
rpc-scope settings get | update --settings-file settings.json
All commands accept --json and --directory path. Generated credentials are saved to owner-only files.`;
async function promptSecret(): Promise<string> {
  if (!stdin.isTTY)
    throw new Error(
      'Use --admin-file with an owner-only file for non-interactive initialization',
    );
  stderr.write('Administrator token (hidden; Enter generates one): ');
  stdin.setRawMode(true);
  stdin.resume();
  return new Promise((resolvePromise, reject) => {
    let value = '';
    const onData = (chunk: Buffer) => {
      for (const character of chunk.toString('utf8')) {
        if (character === '\u0003') {
          cleanup();
          reject(new Error('Cancelled'));
          return;
        }
        if (character === '\r' || character === '\n') {
          cleanup();
          resolvePromise(value);
          return;
        }
        if (character === '\u007f') value = value.slice(0, -1);
        else if (character >= ' ') value += character;
      }
    };
    const cleanup = () => {
      stdin.off('data', onData);
      stdin.setRawMode(false);
      stdin.pause();
      stderr.write('\n');
    };
    stdin.on('data', onData);
  });
}
async function main() {
  const { values: v, positionals: p } = parseArgs({
    allowPositionals: true,
    strict: true,
    options: {
      help: { type: 'boolean' },
      json: { type: 'boolean' },
      yes: { type: 'boolean' },
      directory: { type: 'string' },
      url: { type: 'string' },
      project: { type: 'string' },
      'admin-file': { type: 'string' },
      'secret-file': { type: 'string' },
      name: { type: 'string' },
      description: { type: 'string' },
      role: { type: 'string' },
      credits: { type: 'string' },
      'daily-credits': { type: 'string' },
      rps: { type: 'string' },
      expires: { type: 'string' },
      methods: { type: 'string' },
      key: { type: 'string' },
      'policy-file': { type: 'string' },
      'settings-file': { type: 'string' },
    },
  });
  if (v.help || !p.length) {
    stdout.write(usage + '\n');
    return;
  }
  const directory = resolve(v.directory ?? process.cwd());
  const requireYes = () => {
    if (!v.yes)
      throw new Error(
        'This operation requires --yes after reviewing its target',
      );
  };
  let output: unknown;
  if (p[0] === 'init') {
    let url = v.url;
    if (!url) {
      const prompt = createInterface({ input: stdin, output: stderr });
      try {
        url = await prompt.question('Deployment URL: ');
      } finally {
        prompt.close();
      }
    }
    const token = v['admin-file']
      ? (await readProtectedFile(v['admin-file'])).trim()
      : await promptSecret();
    output = await initialize({
      directory,
      url,
      project: resolve(v.project ?? process.cwd()),
      ...(token ? { adminToken: token } : {}),
    });
  } else if (p[0] === 'deploy') {
    requireYes();
    output = await deployLocal(directory);
  } else if (p[0] === 'configure' && p[1] === 'upstream') {
    requireYes();
    if (!v['secret-file'])
      throw new Error('Provide --secret-file with an owner-only file');
    output = await configureUpstream({
      directory,
      secretFile: v['secret-file'],
    });
  } else if (p[0] === 'doctor') {
    const config = await loadConfig(directory);
    await validateProject(config.project);
    const client = await ManagementClient.local(directory);
    output = {
      localConfiguration: 'valid',
      status: await client.call('/api/status'),
    };
  } else {
    const client = await ManagementClient.local(directory);
    switch (p[0]) {
      case 'status':
        output = await client.call('/api/status');
        break;
      case 'audit':
        output = await client.call('/api/audit');
        break;
      case 'usage': {
        const key = v.key ? await client.resolveKey(v.key) : undefined;
        output = await client.call(
          '/api/usage' + (key ? '?key=' + encodeURIComponent(key.id) : ''),
        );
        break;
      }
      case 'settings':
        if (p[1] === 'get') output = await client.call('/api/settings');
        else if (p[1] === 'update' && v['settings-file'])
          output = await client.call(
            '/api/settings',
            'PUT',
            await readSettingsFile(v['settings-file']),
          );
        else
          throw new Error(
            'Use settings get or settings update --settings-file path',
          );
        break;
      case 'keys': {
        if (p[1] === 'list') {
          output = await client.keys();
          break;
        }
        if (p[1] === 'create') {
          let policy;
          if (v['policy-file']) policy = await readPolicyFile(v['policy-file']);
          else {
            const role = v.role ?? 'read-only';
            if (!Object.hasOwn(ROLES, role)) throw new Error('Unknown role');
            let expiresAt: string | null = null;
            if (v.expires) {
              const duration = /^(\d+)d$/.exec(v.expires);
              if (!duration || Number(duration[1]) > 3650)
                throw new Error(
                  'Expiration must be a duration such as 30d, at most 3650d',
                );
              expiresAt = new Date(
                Date.now() + Number(duration[1]) * 86400000,
              ).toISOString();
            }
            policy = policySchema.parse({
              name: v.name,
              description: v.description ?? '',
              methods: v.methods ? v.methods.split(',') : ROLES[role],
              rps: Number(v.rps ?? 10),
              monthlyCredits: v.credits ? Number(v.credits) : null,
              dailyCredits: v['daily-credits']
                ? Number(v['daily-credits'])
                : null,
              expiresAt,
            });
          }
          output = await deliverCredential(
            await client.create(policy),
            client.config,
            directory,
          );
          break;
        }
        if (!p[2]) throw new Error('Provide a credential name or ID');
        const key = await client.resolveKey(p[2]);
        if (p[1] === 'update') {
          if (!v['policy-file'])
            throw new Error('Provide --policy-file with the complete policy');
          output = await client.update(
            key.id,
            await readPolicyFile(v['policy-file']),
          );
        } else if (p[1] === 'rotate') {
          requireYes();
          output = await deliverCredential(
            await client.rotate(key.id),
            client.config,
            directory,
          );
        } else if (p[1] === 'revoke') {
          requireYes();
          output = await client.revoke(key.id);
        } else throw new Error('Unknown keys operation');
        break;
      }
      default:
        throw new Error('Unknown command. Use --help');
    }
  }
  stdout.write(JSON.stringify(output, null, v.json ? undefined : 2) + '\n');
}
main().catch((error) => {
  stderr.write(
    (error instanceof Error &&
    error.name !== 'SyntaxError' &&
    !error.name.startsWith('Zod')
      ? error.message
      : 'Invalid command input') + '\n',
  );
  process.exitCode = 1;
});
