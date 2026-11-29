import { DurableObject } from 'cloudflare:workers';
import {
  ScopeError,
  type Policy,
  type RpcCall,
  type Settings,
} from '../../../packages/core/src/index';
import type { Env } from './env';
import { ScopeStore } from './store';
import projectionSchema from '../migrations/0001_projections.sql';
export class ScopeCoordinator extends DurableObject<Env> {
  private store: ScopeStore;
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.store = new ScopeStore(ctx.storage.sql, (fn) =>
      ctx.storage.transactionSync(fn),
    );
    ctx.blockConcurrencyWhile(async () => {
      if ((await ctx.storage.getAlarm()) === null)
        await ctx.storage.setAlarm(Date.now() + 60000);
    });
  }
  private result<T>(fn: () => T) {
    try {
      return { ok: true as const, value: fn() };
    } catch (e) {
      if (e instanceof ScopeError)
        return {
          ok: false as const,
          reason: e.reason,
          status: e.status,
          code: e.code,
        };
      throw e;
    }
  }
  create(policy: Policy, hash: string) {
    return this.result(() => this.store.create(policy, hash));
  }
  update(id: string, policy: Policy) {
    return this.result(() => this.store.update(id, policy));
  }
  rotate(id: string, hash: string) {
    return this.result(() => this.store.rotate(id, hash));
  }
  revoke(id: string) {
    return this.result(() => this.store.revoke(id));
  }
  list() {
    return this.result(() => this.store.list());
  }
  settings() {
    return this.result(() => this.store.settings());
  }
  configure(value: Settings) {
    return this.result(() => this.store.configure(value));
  }
  audits() {
    return this.result(() => this.store.audits());
  }
  admit(hash: string, calls: RpcCall[]) {
    return this.result(() => this.store.admit(hash, calls));
  }
  settle(
    id: string,
    calls: RpcCall[],
    response: unknown,
    gatewayMs: number,
    upstreamMs: number,
    ok: boolean,
  ) {
    return this.result(() =>
      this.store.settle(id, calls, response, gatewayMs, upstreamMs, ok),
    );
  }
  block(reason: string) {
    return this.result(() => this.store.block(reason));
  }
  usage(keyId?: string) {
    return this.result(() => this.store.usage(keyId));
  }
  upstreamAudit(action: string) {
    return this.result(() =>
      this.store.atomic(() =>
        this.store.record('upstream.' + action, 'deployment'),
      ),
    );
  }
  async alarm() {
    await this.ctx.storage.setAlarm(Date.now() + 60000);
    this.store.maintain();
    // Snapshot acknowledgements include data so a newer aggregate cannot be deleted during D1 I/O.
    const schemaResults = await this.env.DB.batch(
      projectionSchema
        .split(';')
        .map((sql) => sql.trim())
        .filter(Boolean)
        .map((sql) => this.env.DB.prepare(sql)),
    );
    if (schemaResults.some((result) => !result.success))
      throw new Error('projection_schema_unavailable');
    const rows = this.store.projectionSnapshots();
    if (rows.length) {
      const statements = rows.map((row) =>
        this.env.DB.prepare(
          'INSERT INTO projections(id,kind,data) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data',
        ).bind(row.id, row.kind, row.data),
      );
      const results = await this.env.DB.batch(statements);
      if (results.some((r) => !r.success))
        throw new Error('projection_unavailable');
      this.ctx.storage.transactionSync(() => {
        for (const row of rows) this.store.acknowledgeProjection(row);
      });
    }
    if (Number(this.store.one('SELECT COUNT(*) AS n FROM outbox')?.n) > 100)
      await this.ctx.storage.setAlarm(Date.now() + 1000);
  }
}
