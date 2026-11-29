import { constants } from 'node:fs';
import {
  copyFile,
  lstat,
  mkdir,
  open,
  readFile,
  readdir,
  realpath,
} from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { z } from 'zod';
import {
  boundedText,
  credentialSchema,
  policySchema,
  settingsSchema,
  type Policy,
} from '../../core/src/index';

export function deploymentUrl(input: string): string {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new Error('Provide a valid deployment URL');
  }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (
    (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== '/'
  )
    throw new Error(
      'Use an HTTPS deployment origin without credentials, query, or path',
    );
  return url.origin;
}
const configSchema = z
  .object({
    url: z.string().transform(deploymentUrl),
    project: z.string().min(1),
  })
  .strict();
export type Config = z.infer<typeof configSchema>;
export const configDirectory = (path = process.cwd()) =>
  resolve(path, '.rpc-scope');
async function secureDirectory(path: string): Promise<void> {
  await mkdir(path, { recursive: true, mode: 0o700 });
  const stat = await lstat(path);
  if (
    stat.isSymbolicLink() ||
    !stat.isDirectory() ||
    (process.getuid && stat.uid !== process.getuid()) ||
    (stat.mode & 0o077) !== 0
  )
    throw new Error(
      'Local configuration directory must be owner-only and not a symlink',
    );
}
export async function readProtectedFile(path: string): Promise<string> {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = await handle.stat();
    if (
      !stat.isFile() ||
      stat.size > 1_048_576 ||
      (stat.mode & 0o077) !== 0 ||
      (process.getuid && stat.uid !== process.getuid())
    )
      throw new Error(
        'Secret files must be owner-readable only and owned by this user',
      );
    return await handle.readFile('utf8');
  } finally {
    await handle.close();
  }
}
export async function writeProtectedFile(
  path: string,
  value: string,
): Promise<void> {
  await secureDirectory(dirname(path));
  const file = await open(path, 'wx', 0o600);
  try {
    await file.writeFile(value, 'utf8');
    await file.sync();
  } finally {
    await file.close();
  }
}
async function copyTemplate(source: URL, target: string): Promise<void> {
  await mkdir(target, { recursive: true });
  for (const entry of await readdir(source, { withFileTypes: true })) {
    const input = new URL(
      entry.name + (entry.isDirectory() ? '/' : ''),
      source,
    );
    const output = join(target, entry.name);
    if (entry.isDirectory()) await copyTemplate(input, output);
    else if (entry.isFile())
      await copyFile(input, output, constants.COPYFILE_EXCL);
    else throw new Error('Invalid packaged deployment template');
  }
}
async function protectStateDirectory(directory: string) {
  await secureDirectory(directory);
  const file = await open(
    join(directory, '.gitignore'),
    constants.O_WRONLY |
      constants.O_CREAT |
      constants.O_TRUNC |
      constants.O_NOFOLLOW,
    0o600,
  );
  try {
    await file.writeFile('*\n');
  } finally {
    await file.close();
  }
}
export async function initialize(options: {
  directory: string;
  url: string;
  project: string;
  adminToken?: string;
}) {
  const url = deploymentUrl(options.url);
  const directory = configDirectory(options.directory);
  await protectStateDirectory(directory);
  await mkdir(options.project, { recursive: true });
  const project = await realpath(options.project);
  let existing = false;
  try {
    await validateProject(project);
    existing = true;
  } catch {}
  if (!existing)
    await copyTemplate(new URL('../template/', import.meta.url), project);
  const config = configSchema.parse({ url, project });
  const token =
    options.adminToken ??
    crypto.randomUUID().replaceAll('-', '') +
      crypto.randomUUID().replaceAll('-', '');
  if (!/^[\x21-\x7e]{32,256}$/.test(token))
    throw new Error(
      'Administrator token must be 32–256 printable non-space characters',
    );
  // Create config first so a repeated init never overwrites an existing administrator token.
  await writeProtectedFile(
    join(directory, 'config.json'),
    JSON.stringify(config, null, 2) + '\n',
  );
  await writeProtectedFile(join(directory, 'admin-token'), token + '\n');
  return {
    configPath: join(directory, 'config.json'),
    adminTokenFile: join(directory, 'admin-token'),
    url: config.url,
  };
}
export async function loadConfig(directory = process.cwd()): Promise<Config> {
  return configSchema.parse(
    JSON.parse(
      await readProtectedFile(join(configDirectory(directory), 'config.json')),
    ),
  );
}
export class ManagementClient {
  constructor(
    readonly config: Config,
    private token: string,
    private request: typeof fetch = fetch,
  ) {}
  static async local(directory = process.cwd()) {
    const config = await loadConfig(directory);
    const token = (
      await readProtectedFile(join(configDirectory(directory), 'admin-token'))
    ).trim();
    if (token.length < 32 || token.length > 256)
      throw new Error('Invalid local administrator token');
    return new ManagementClient(config, token);
  }
  async call(path: string, method = 'GET', body?: unknown): Promise<unknown> {
    if (!/^\/api\/[a-z0-9/?=&%_.-]+$/i.test(path))
      throw new Error('Invalid management API path');
    let response: Response;
    try {
      response = await this.request(this.config.url + path, {
        method,
        headers: {
          Authorization: `Bearer ${this.token}`,
          'Content-Type': 'application/json',
        },
        redirect: 'error',
        signal: AbortSignal.timeout(30000),
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch {
      throw new Error('Management API unavailable');
    }
    if (!response.ok)
      throw new Error(`Management API rejected request (${response.status})`);
    try {
      return JSON.parse(await boundedText(response.body, 8_388_608));
    } catch {
      throw new Error('Invalid management API response');
    }
  }
  async keys() {
    return z.array(credentialSchema).parse(await this.call('/api/keys'));
  }
  async resolveKey(nameOrId: string) {
    const matches = (await this.keys()).filter(
      (k) => k.id === nameOrId || k.policy.name === nameOrId,
    );
    if (matches.length !== 1)
      throw new Error(
        matches.length
          ? 'Credential name is ambiguous; use its ID'
          : 'Credential not found',
      );
    return matches[0];
  }
  async create(policy: Policy) {
    return issuedSchema.parse(
      await this.call('/api/keys', 'POST', policySchema.parse(policy)),
    );
  }
  async rotate(id: string) {
    return issuedSchema.parse(
      await this.call(`/api/keys/${encodeURIComponent(id)}/rotate`, 'POST'),
    );
  }
  async update(id: string, policy: Policy) {
    return credentialSchema.parse(
      await this.call(
        `/api/keys/${encodeURIComponent(id)}`,
        'PUT',
        policySchema.parse(policy),
      ),
    );
  }
  async revoke(id: string) {
    return credentialSchema.parse(
      await this.call(`/api/keys/${encodeURIComponent(id)}/revoke`, 'POST'),
    );
  }
}
const issuedSchema = z
  .object({
    key: credentialSchema,
    secret: z.string().regex(/^scope_[0-9a-f]{64}$/),
  })
  .strict();
export async function deliverCredential(
  issued: z.infer<typeof issuedSchema>,
  config: Config,
  directory = process.cwd(),
) {
  await protectStateDirectory(configDirectory(directory));
  const path = join(
    configDirectory(directory),
    'credentials',
    `${issued.key.id}-${crypto.randomUUID()}.json`,
  );
  await writeProtectedFile(
    path,
    JSON.stringify(
      {
        id: issued.key.id,
        name: issued.key.policy.name,
        secret: issued.secret,
        mainnet: `${config.url}/?api-key=${issued.secret}`,
        devnet: `${config.url}/devnet?api-key=${issued.secret}`,
      },
      null,
      2,
    ) + '\n',
  );
  return {
    id: issued.key.id,
    name: issued.key.policy.name,
    credentialFile: path,
  };
}
export async function readPolicyFile(path: string) {
  return policySchema.parse(JSON.parse(await readFile(path, 'utf8')));
}
export async function readSettingsFile(path: string) {
  return settingsSchema.parse(JSON.parse(await readFile(path, 'utf8')));
}
export async function validateProject(project: string) {
  const path = resolve(project, 'wrangler.json');
  const stat = await lstat(path);
  if (!stat.isFile() || stat.isSymbolicLink())
    throw new Error('Project must contain wrangler.json');
  return path;
}
export async function runWrangler(
  project: string,
  args: string[],
  secret?: string,
): Promise<void> {
  const config = await validateProject(project);
  const require = createRequire(import.meta.url);
  let cli: string;
  try {
    cli = require.resolve('wrangler/bin/wrangler.js');
  } catch {
    throw new Error('Install the pinned Wrangler dependency before deploying');
  }
  await new Promise<void>((resolvePromise, reject) => {
    const child = spawn(process.execPath, [cli, ...args, '--config', config], {
      cwd: project,
      shell: false,
      stdio: [secret === undefined ? 'inherit' : 'pipe', 'ignore', 'ignore'],
      env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
    });
    child.once('error', () => reject(new Error('Could not start Wrangler')));
    child.once('exit', (code) =>
      code === 0
        ? resolvePromise()
        : reject(
            new Error(
              'Wrangler failed; inspect Cloudflare configuration and authentication locally',
            ),
          ),
    );
    if (secret !== undefined) {
      child.stdin?.on('error', () => {});
      child.stdin?.end(secret + '\n');
    }
  });
}
export async function configureUpstream(options: {
  directory: string;
  secretFile: string;
}) {
  const client = await ManagementClient.local(options.directory);
  const secret = (await readProtectedFile(options.secretFile)).trim();
  if (!/^[A-Za-z0-9_-]{8,256}$/.test(secret))
    throw new Error('Invalid Helius key file');
  await runWrangler(
    client.config.project,
    ['secret', 'put', 'HELIUS_API_KEY'],
    secret,
  );
  await client.call('/api/upstream/audit', 'POST', { action: 'configured' });
  return { configured: true };
}
export async function deployLocal(directory = process.cwd()) {
  const client = await ManagementClient.local(directory);
  await runWrangler(client.config.project, ['deploy']);
  const token = (
    await readProtectedFile(join(configDirectory(directory), 'admin-token'))
  ).trim();
  await runWrangler(
    client.config.project,
    ['secret', 'put', 'ADMIN_TOKEN'],
    token,
  );
  return { deployed: true, url: client.config.url };
}
