import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { build } from 'esbuild';
import { Miniflare } from 'miniflare';
import workerConfig from '../wrangler.json';

export const TEST_ADMIN = 'rpc-scope-local-test-admin-' + 'a'.repeat(40);
export const TEST_UPSTREAM = 'helius-local-mock-only';
export const TEST_SETTINGS = {
  dailyCredits: 100_000,
  monthlyCredits: 1_000_000,
  rps: 1000,
  rpcRps: 1000,
  dasRps: 1000,
  sendRps: 1000,
  programRps: 1000,
  billingDay: 1,
};

async function requireLocalListener() {
  await new Promise<void>((resolvePromise, reject) => {
    const server = createServer();
    server.once('error', (error: NodeJS.ErrnoException) => {
      reject(
        new Error(
          `Local Cloudflare runtime cannot start: localhost listener ${error.code ?? 'failed'}. No runtime checks were executed.`,
        ),
      );
    });
    server.listen(0, '127.0.0.1', () => server.close(() => resolvePromise()));
  });
}

export async function createRuntime(
  options: {
    port?: number;
    host?: string;
    assetsDirectory?: string;
    persistPath?: string;
    adminToken?: string;
    upstreamKey?: string;
  } = {},
) {
  await requireLocalListener();
  const admin = options.adminToken ?? TEST_ADMIN;
  const upstreamKey = options.upstreamKey ?? TEST_UPSTREAM;
  const stats = {
    forwarded: 0,
    direct: 0,
    urls: [] as string[],
    fault: 'healthy' as
      | 'healthy'
      | 'redirect'
      | 'http-error'
      | 'malformed'
      | 'leak'
      | 'delay',
    delayMs: 0,
  };
  // Only this test bundle exposes alarm flushing. Production entry points are unchanged.
  const entry = `
    import app, { ScopeCoordinator } from './apps/gateway/src/index.ts';
    export class RuntimeTestCoordinator extends ScopeCoordinator {
      async flushForTest() {
        for (let i=0;i<200;i++) {
          await this.alarm();
          const pending=Array.from(this.ctx.storage.sql.exec('SELECT COUNT(*) AS n FROM outbox'))[0].n;
          if (pending===0) return {pending};
        }
        throw new Error('Outbox did not drain');
      }
    }
    export default {
      async fetch(request,env,ctx) {
        if(new URL(request.url).pathname==='/__test/flush') {
          if(request.headers.get('Authorization')!=='Bearer '+env.ADMIN_TOKEN) return new Response(null,{status:401});
          return Response.json(await env.SCOPE.get(env.SCOPE.idFromName('deployment')).flushForTest());
        }
        if(new URL(request.url).pathname==='/__test/direct') {
          return fetch('https://mainnet.helius-rpc.com/',{method:'POST',headers:{'Content-Type':'application/json','X-RPC-Scope-Benchmark':'direct'},body:await request.text()});
        }
        return app.fetch(request,env,ctx);
      }
    };`;
  const bundled = await build({
    stdin: {
      contents: entry,
      resolveDir: process.cwd(),
      sourcefile: 'runtime-test-entry.ts',
      loader: 'ts',
    },
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
    loader: { '.sql': 'text' },
    external: ['cloudflare:workers'],
  });
  const mf = new Miniflare({
    name: 'rpc-scope-runtime',
    modules: true,
    script: bundled.outputFiles[0].text,
    compatibilityDate: workerConfig.compatibility_date,
    ...(options.port === undefined ? {} : { port: options.port }),
    ...(options.host === undefined ? {} : { host: options.host }),
    durableObjects: {
      SCOPE: {
        className: 'RuntimeTestCoordinator',
        useSQLite: true,
        unsafeUniqueKey: 'rpc-scope-runtime',
      },
    },
    d1Databases: ['DB'],
    ...(options.persistPath
      ? {
          durableObjectsPersist: resolve(options.persistPath, 'do'),
          d1Persist: resolve(options.persistPath, 'd1'),
        }
      : {}),
    ...(options.assetsDirectory
      ? {
          assets: {
            directory: resolve(options.assetsDirectory),
            binding: 'ASSETS',
            routerConfig: {
              has_user_worker: true,
              invoke_user_worker_ahead_of_assets: true,
            },
          },
        }
      : {}),
    bindings: { ADMIN_TOKEN: admin, HELIUS_API_KEY: upstreamKey },
    outboundService: async (request) => {
      const direct = request.headers.get('X-RPC-Scope-Benchmark') === 'direct';
      if (direct) stats.direct++;
      else stats.forwarded++;
      const url = new URL(request.url);
      if (
        !['mainnet.helius-rpc.com', 'devnet.helius-rpc.com'].includes(
          url.hostname,
        )
      )
        throw new Error('Unexpected upstream destination');
      if (!direct && url.searchParams.get('api-key') !== upstreamKey)
        throw new Error('Upstream credential was not injected');
      stats.urls.push(url.origin + url.pathname);
      if (stats.delayMs) await new Promise((r) => setTimeout(r, stats.delayMs));
      if (stats.fault === 'redirect')
        return new Response(null, {
          status: 302,
          headers: {
            Location: 'https://untrusted.example/?api-key=' + upstreamKey,
          },
        });
      if (stats.fault === 'http-error')
        return Response.json({ error: 'mock unavailable' }, { status: 503 });
      if (stats.fault === 'malformed') return new Response('not JSON');
      if (stats.fault === 'leak') {
        const escaped = Array.from(
          upstreamKey,
          (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'),
        ).join('');
        const body = JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          error: { code: -32000, message: upstreamKey },
        });
        return new Response(
          body.replace(JSON.stringify(upstreamKey), '"' + escaped + '"'),
        );
      }
      if (stats.fault === 'delay')
        await new Promise((r) => setTimeout(r, 16000));
      const body: unknown = await request.json();
      const reply = (value: unknown) => {
        if (!value || typeof value !== 'object' || !('id' in value))
          return null;
        const method = 'method' in value ? value.method : '';
        return {
          jsonrpc: '2.0',
          id: value.id,
          result:
            method === 'getHealth'
              ? 'ok'
              : method === 'getTransactionsForAddress'
                ? { data: [] }
                : 42,
        };
      };
      if (Array.isArray(body)) {
        const replies = body.map(reply).filter((r) => r !== null);
        return replies.length
          ? Response.json(replies)
          : new Response(null, { status: 204 });
      }
      const response = reply(body);
      return response
        ? Response.json(response)
        : new Response(null, { status: 204 });
    },
  });
  try {
    await mf.ready;
  } catch (error) {
    await mf.dispose();
    throw error;
  }
  const api = (path: string, method = 'GET', body?: unknown, token = admin) =>
    mf.dispatchFetch('https://scope.test' + path, {
      method,
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const rpc = (
    secret: string,
    body: unknown,
    network: 'mainnet' | 'devnet' = 'mainnet',
  ) =>
    mf.dispatchFetch(
      'https://scope.test' + (network === 'devnet' ? '/devnet' : '/'),
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + secret,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      },
    );
  return {
    mf,
    admin,
    stats,
    api,
    rpc,
    flush: () => api('/__test/flush', 'POST'),
    dispose: () => mf.dispose(),
  };
}
export type Runtime = Awaited<ReturnType<typeof createRuntime>>;
