import { z } from 'zod';
import {
  chargeQuota,
  quotaSchema,
  reserveRate,
  type QuotaState,
} from './quota';
import {
  authorize,
  METHODS,
  periods,
  PRICING_VERSION,
  reconciledCost,
  type RpcCall,
  credentialSchema,
  DEFAULT_SETTINGS,
  policySchema,
  settingsSchema,
  ScopeError,
  type Credential,
  type Policy,
  type Settings,
} from '../../../packages/core/src/index';

export interface Sql {
  exec(
    query: string,
    ...bindings: (string | number | null)[]
  ): Iterable<Record<string, unknown>>;
}
export class ScopeStore {
  private credentialCache = new Map<string, Credential>();
  private settingsCache: Settings | undefined;
  public atomic: <T>(fn: () => T) => T;
  constructor(
    public sql: Sql,
    transaction: <T>(fn: () => T) => T,
  ) {
    this.atomic = (fn) => {
      try {
        return transaction(fn);
      } catch (error) {
        this.credentialCache.clear();
        this.settingsCache = undefined;
        throw error;
      }
    };
    sql.exec(`CREATE TABLE IF NOT EXISTS credentials(id TEXT PRIMARY KEY, hash TEXT UNIQUE NOT NULL, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS settings(id INTEGER PRIMARY KEY CHECK(id=1), data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS audit(id TEXT PRIMARY KEY, at TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS outbox(id TEXT PRIMARY KEY, kind TEXT NOT NULL, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS counters(scope TEXT NOT NULL, period TEXT NOT NULL, credits INTEGER NOT NULL, PRIMARY KEY(scope,period));
      CREATE TABLE IF NOT EXISTS rates(scope TEXT NOT NULL, at INTEGER NOT NULL, count INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS rates_scope_at ON rates(scope,at);
      CREATE TABLE IF NOT EXISTS reservations(id TEXT PRIMARY KEY, at INTEGER NOT NULL, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS quota_state(scope TEXT PRIMARY KEY, data TEXT NOT NULL, generation INTEGER NOT NULL DEFAULT 1);
      CREATE TABLE IF NOT EXISTS usage(day TEXT NOT NULL, keyId TEXT NOT NULL, method TEXT NOT NULL, reason TEXT NOT NULL, requests INTEGER NOT NULL DEFAULT 0, credits INTEGER NOT NULL DEFAULT 0, success INTEGER NOT NULL DEFAULT 0, failed INTEGER NOT NULL DEFAULT 0, blocked INTEGER NOT NULL DEFAULT 0, gatewayMs REAL NOT NULL DEFAULT 0, upstreamMs REAL NOT NULL DEFAULT 0, generation INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(day,keyId,method,reason));`);
    if (
      !Array.from(sql.exec('PRAGMA table_info(usage)')).some(
        (row) => row.name === 'generation',
      )
    )
      sql.exec(
        'ALTER TABLE usage ADD COLUMN generation INTEGER NOT NULL DEFAULT 0',
      );
    sql.exec(
      'INSERT OR IGNORE INTO settings VALUES(1,?)',
      JSON.stringify(DEFAULT_SETTINGS),
    );
  }
  one(
    query: string,
    ...values: (string | number | null)[]
  ): Record<string, unknown> | undefined {
    return Array.from(this.sql.exec(query, ...values))[0];
  }
  settings(): Settings {
    this.settingsCache ??= settingsSchema.parse(
      JSON.parse(
        String(this.one('SELECT data FROM settings WHERE id=1')?.data),
      ),
    );
    return structuredClone(this.settingsCache);
  }
  list(): Credential[] {
    return Array.from(
      this.sql.exec('SELECT data FROM credentials ORDER BY id'),
    ).map((r) =>
      this.withLastUsed(credentialSchema.parse(JSON.parse(String(r.data)))),
    );
  }
  key(id: string): Credential {
    const r = this.one('SELECT data FROM credentials WHERE id=?', id);
    if (!r) throw new ScopeError('key_not_found', 404);
    return this.withLastUsed(
      credentialSchema.parse(JSON.parse(String(r.data))),
    );
  }
  private withLastUsed(key: Credential): Credential {
    const row = this.one('SELECT data FROM quota_state WHERE scope=?', key.id);
    if (row)
      key.lastUsedAt =
        quotaSchema.parse(JSON.parse(String(row.data))).lastUsedAt ??
        key.lastUsedAt;
    return key;
  }
  private mark(kind: string, data: unknown, id: string) {
    this.sql.exec(
      'INSERT OR IGNORE INTO outbox VALUES(?,?,?)',
      id,
      kind,
      JSON.stringify(data),
    );
  }
  queue(kind: string, data: unknown, id: string = crypto.randomUUID()) {
    this.sql.exec(
      'INSERT INTO outbox VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data',
      id,
      kind,
      JSON.stringify(data),
    );
  }
  record(action: string, target: string) {
    const event = {
      id: crypto.randomUUID(),
      at: new Date().toISOString(),
      action,
      target,
    };
    this.sql.exec(
      'INSERT INTO audit VALUES(?,?,?,?)',
      event.id,
      event.at,
      action,
      target,
    );
    this.queue('audit', event);
  }
  save(key: Credential, hash: string) {
    this.credentialCache.clear();
    this.sql.exec(
      'INSERT INTO credentials VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET hash=excluded.hash,data=excluded.data',
      key.id,
      hash,
      JSON.stringify(key),
    );
    this.queue('credential', { ...key, hash }, 'credential:' + key.id);
  }
  create(policy: Policy, hash: string): Credential {
    return this.atomic(() => {
      // shortcut: at most 500 retained credentials; add paginated storage before larger deployments.
      if (Number(this.one('SELECT COUNT(*) AS n FROM credentials')?.n) >= 500)
        throw new ScopeError('key_limit', 409);
      const key: Credential = {
        id: crypto.randomUUID(),
        policy: policySchema.parse(policy),
        status: 'active',
        createdAt: new Date().toISOString(),
        lastUsedAt: null,
      };
      this.save(key, hash);
      this.record('credential.create', key.id);
      return key;
    });
  }
  update(id: string, policy: Policy): Credential {
    return this.atomic(() => {
      const key = this.key(id);
      key.policy = policySchema.parse(policy);
      this.save(key, this.hashFor(id));
      this.record('credential.update', id);
      return key;
    });
  }
  hashFor(id: string): string {
    const r = this.one('SELECT hash FROM credentials WHERE id=?', id);
    if (!r) throw new ScopeError('key_not_found', 404);
    return String(r.hash);
  }
  rotate(id: string, hash: string): Credential {
    return this.atomic(() => {
      const key = this.key(id);
      if (key.status !== 'active') throw new ScopeError('key_revoked', 409);
      this.save(key, hash);
      this.record('credential.rotate', id);
      return key;
    });
  }
  revoke(id: string): Credential {
    return this.atomic(() => {
      const key = this.key(id);
      key.status = 'revoked';
      this.save(key, this.hashFor(id));
      this.record('credential.revoke', id);
      return key;
    });
  }
  configure(settings: Settings): Settings {
    return this.atomic(() => {
      const parsed = settingsSchema.parse(settings);
      this.settingsCache = undefined;
      this.sql.exec(
        'UPDATE settings SET data=? WHERE id=1',
        JSON.stringify(parsed),
      );
      this.queue('settings', parsed, 'settings');
      this.record('settings.update', 'deployment');
      return parsed;
    });
  }
  authenticate(hash: string, now = Date.now()): Credential {
    let key = this.credentialCache.get(hash);
    if (!key) {
      const row = this.one('SELECT data FROM credentials WHERE hash=?', hash);
      if (!row) throw new ScopeError('invalid_credential', 401);
      key = credentialSchema.parse(JSON.parse(String(row.data)));
      this.credentialCache.set(hash, key);
    }
    if (key.status !== 'active') throw new ScopeError('key_revoked', 401);
    if (key.policy.expiresAt && Date.parse(key.policy.expiresAt) <= now)
      throw new ScopeError('key_expired', 401);
    return structuredClone(key);
  }
  audits(): unknown[] {
    return Array.from(
      this.sql.exec('SELECT * FROM audit ORDER BY at DESC LIMIT 200'),
    );
  }

  private loadQuota(
    scope: string,
    lastUsedAt: string | null = null,
  ): QuotaState {
    const row = this.one('SELECT data FROM quota_state WHERE scope=?', scope);
    if (row) return quotaSchema.parse(JSON.parse(String(row.data)));
    const credits = Object.fromEntries(
      Array.from(
        this.sql.exec(
          'SELECT period,credits FROM counters WHERE scope=?',
          scope,
        ),
      ).map((item) => [String(item.period), Number(item.credits)]),
    );
    const scopes =
      scope === 'global'
        ? ['global', 'rpc', 'das', 'send', 'program']
        : [scope];
    const windows: QuotaState['windows'] = {};
    for (const name of scopes) {
      windows[name] = Array.from(
        this.sql.exec('SELECT at,count FROM rates WHERE scope=?', name),
      ).map((item) => [Number(item.at), Number(item.count)]);
    }
    return quotaSchema.parse({ credits, windows, lastUsedAt });
  }
  private persistQuotas(global: QuotaState, keyId: string, key: QuotaState) {
    this.sql.exec(
      'INSERT INTO quota_state(scope,data,generation) VALUES(?,?,1),(?,?,1) ON CONFLICT(scope) DO UPDATE SET data=excluded.data,generation=quota_state.generation+1',
      'global',
      JSON.stringify(global),
      keyId,
      JSON.stringify(key),
    );
  }
  used(scope: string, period: string): number {
    return this.loadQuota(scope).credits[period] ?? 0;
  }
  private usageDelta(
    keyId: string,
    method: string,
    reason: string,
    day: string,
    values: {
      requests?: number;
      credits?: number;
      success?: number;
      failed?: number;
      blocked?: number;
      gatewayMs?: number;
      upstreamMs?: number;
    },
  ) {
    this.sql.exec(
      `INSERT INTO usage(day,keyId,method,reason,requests,credits,success,failed,blocked,gatewayMs,upstreamMs,generation) VALUES(?,?,?,?,?,?,?,?,?,?,?,1) ON CONFLICT(day,keyId,method,reason) DO UPDATE SET requests=requests+excluded.requests,credits=credits+excluded.credits,success=success+excluded.success,failed=failed+excluded.failed,blocked=blocked+excluded.blocked,gatewayMs=gatewayMs+excluded.gatewayMs,upstreamMs=upstreamMs+excluded.upstreamMs,generation=usage.generation+1`,
      day,
      keyId,
      method,
      reason,
      values.requests ?? 0,
      values.credits ?? 0,
      values.success ?? 0,
      values.failed ?? 0,
      values.blocked ?? 0,
      values.gatewayMs ?? 0,
      values.upstreamMs ?? 0,
    );
    this.mark(
      'usage',
      { day, keyId, method, reason },
      'usage:' + JSON.stringify([day, keyId, method, reason]),
    );
  }

  block(reason: string, keyId = '', calls: RpcCall[] = [], now = Date.now()) {
    const day = new Date(now).toISOString().slice(0, 10);
    const methods = calls.length
      ? calls.map((c) =>
          Object.hasOwn(METHODS, c.method) ? c.method : 'unknown',
        )
      : ['unknown'];
    this.atomic(() => {
      const counts = new Map<string, number>();
      for (const method of methods)
        counts.set(method, (counts.get(method) ?? 0) + 1);
      for (const [method, count] of counts)
        this.usageDelta(keyId, method, reason, day, {
          requests: count,
          blocked: count,
        });
    });
  }
  admit(
    hash: string,
    calls: RpcCall[],
    now = Date.now(),
  ): { id: string; keyId: string; estimatedCredits: number } {
    let keyId = '';
    try {
      return this.atomic(() => {
        const key = this.authenticate(hash, now);
        keyId = key.id;
        const costs = authorize(calls, key.policy);
        const settings = this.settings();
        const p = periods(now, settings.billingDay);
        const globalQuota = this.loadQuota('global');
        const keyQuota = this.loadQuota(key.id, key.lastUsedAt);
        const total = costs.reduce((a, b) => a + b, 0);
        for (const [scope, period, limit] of [
          ['global', 'day:' + p.day, settings.dailyCredits],
          ['global', 'month:' + p.month, settings.monthlyCredits],
          [key.id, 'day:' + p.day, key.policy.dailyCredits],
          [key.id, 'month:' + p.month, key.policy.monthlyCredits],
        ] as const) {
          if (
            limit !== null &&
            ((scope === 'global' ? globalQuota : keyQuota).credits[period] ??
              0) +
              total >
              limit
          )
            throw new ScopeError('credit_budget_exceeded', 429, -32005);
        }
        const categories = { rpc: 0, das: 0, send: 0, program: 0 };
        for (const call of calls) {
          const category = METHODS[call.method].category;
          if (category !== 'das') categories.rpc++;
          if (category !== 'rpc') categories[category]++;
        }
        const rates: [string, number, number][] = [
          ['global', calls.length, settings.rps],
          [key.id, calls.length, key.policy.rps],
          ['rpc', categories.rpc, settings.rpcRps],
          ['das', categories.das, settings.dasRps],
          ['send', categories.send, settings.sendRps],
          ['program', categories.program, settings.programRps],
        ];
        for (const [scope, count, limit] of rates)
          reserveRate(
            scope === key.id ? keyQuota : globalQuota,
            scope,
            count,
            limit,
            now,
          );
        for (const state of [globalQuota, keyQuota]) {
          chargeQuota(state, 'day:' + p.day, total);
          chargeQuota(state, 'month:' + p.month, total);
        }
        keyQuota.lastUsedAt = new Date(now).toISOString();
        this.persistQuotas(globalQuota, key.id, keyQuota);
        const id = crypto.randomUUID();
        const reservation = {
          keyId: key.id,
          periods: p,
          costs,
          methods: calls.map((c) => c.method),
        };
        this.sql.exec(
          'INSERT INTO reservations VALUES(?,?,?)',
          id,
          now,
          JSON.stringify(reservation),
        );
        this.mark('credential', { id: key.id }, 'credential:' + key.id);
        const metrics = new Map<
          string,
          { requests: number; credits: number }
        >();
        calls.forEach((call, i) => {
          const value = metrics.get(call.method) ?? { requests: 0, credits: 0 };
          value.requests++;
          value.credits += costs[i];
          metrics.set(call.method, value);
        });
        for (const [method, values] of metrics)
          this.usageDelta(key.id, method, 'admitted', p.day, values);
        return { id, keyId: key.id, estimatedCredits: total };
      });
    } catch (e) {
      if (e instanceof ScopeError) this.block(e.reason, keyId, calls, now);
      throw e;
    }
  }
  settle(
    id: string,
    calls: RpcCall[],
    response: unknown,
    gatewayMs: number,
    upstreamMs: number,
    transportOk: boolean,
  ) {
    this.atomic(() => {
      const row = this.one('SELECT data FROM reservations WHERE id=?', id);
      if (!row) return;
      const r = z
        .object({
          keyId: z.string(),
          periods: z.object({ day: z.string(), month: z.string() }),
          costs: z.array(z.number()),
          methods: z.array(z.string()),
        })
        .parse(JSON.parse(String(row.data)));
      const replies = Array.isArray(response) ? response : [response];
      let refundTotal = 0;
      const metrics = new Map<
        string,
        {
          credits: number;
          success: number;
          failed: number;
          gatewayMs: number;
          upstreamMs: number;
        }
      >();
      for (let i = 0; i < r.costs.length; i++) {
        const call = calls[i];
        const reply =
          call?.id === undefined
            ? undefined
            : replies.find(
                (v) =>
                  v && typeof v === 'object' && 'id' in v && v.id === call.id,
              );
        const valid =
          transportOk &&
          reply &&
          typeof reply === 'object' &&
          'jsonrpc' in reply &&
          reply.jsonrpc === '2.0';
        const failed =
          call?.id === undefined ? !transportOk : !valid || 'error' in reply;
        const actual =
          valid && call ? reconciledCost(call, r.costs[i], reply) : r.costs[i];
        const refund = r.costs[i] - actual;
        refundTotal += refund;
        const value = metrics.get(r.methods[i]) ?? {
          credits: 0,
          success: 0,
          failed: 0,
          gatewayMs: 0,
          upstreamMs: 0,
        };
        value.credits -= refund;
        value.success += failed ? 0 : 1;
        value.failed += failed ? 1 : 0;
        value.gatewayMs += gatewayMs / r.costs.length;
        value.upstreamMs += upstreamMs / r.costs.length;
        metrics.set(r.methods[i], value);
      }
      if (refundTotal > 0) {
        const globalQuota = this.loadQuota('global');
        const keyQuota = this.loadQuota(r.keyId);
        for (const state of [globalQuota, keyQuota]) {
          chargeQuota(state, 'day:' + r.periods.day, -refundTotal);
          chargeQuota(state, 'month:' + r.periods.month, -refundTotal);
        }
        this.persistQuotas(globalQuota, r.keyId, keyQuota);
      }
      for (const [method, values] of metrics)
        this.usageDelta(r.keyId, method, 'admitted', r.periods.day, values);
      this.sql.exec('DELETE FROM reservations WHERE id=?', id);
    });
  }
  maintain(now = Date.now()) {
    for (const row of Array.from(
      this.sql.exec(
        'SELECT id FROM reservations WHERE at<? LIMIT 100',
        now - 86400000,
      ),
    ))
      this.settle(String(row.id), [], null, 0, 0, false);
    const cutoff = new Date(now - 90 * 86400000).toISOString().slice(0, 10);
    this.sql.exec(
      "DELETE FROM usage WHERE day<? AND NOT EXISTS (SELECT 1 FROM outbox WHERE outbox.id='usage:'||json_array(usage.day,usage.keyId,usage.method,usage.reason))",
      cutoff,
    );
    this.sql.exec('DELETE FROM audit WHERE at<?', cutoff);
    if (
      this.one('SELECT id FROM reservations WHERE at<? LIMIT 1', now - 86400000)
    )
      return;
    const global = this.one(
      'SELECT data FROM quota_state WHERE scope=?',
      'global',
    );
    const day = new Date(now).toISOString().slice(0, 10);
    if (
      !global ||
      quotaSchema.parse(JSON.parse(String(global.data))).prunedDay === day
    )
      return;
    const creditCutoff = new Date(now - 120 * 86400000)
      .toISOString()
      .slice(0, 10);
    this.atomic(() => {
      for (const row of Array.from(
        this.sql.exec('SELECT scope,data FROM quota_state'),
      )) {
        const state = quotaSchema.parse(JSON.parse(String(row.data)));
        let changed = false;
        for (const period of Object.keys(state.credits))
          if (period.slice(period.indexOf(':') + 1) < creditCutoff) {
            delete state.credits[period];
            changed = true;
          }
        if (row.scope === 'global') {
          state.prunedDay = day;
          changed = true;
        }
        if (changed)
          this.sql.exec(
            'UPDATE quota_state SET data=?,generation=generation+1 WHERE scope=?',
            JSON.stringify(state),
            String(row.scope),
          );
      }
    });
  }
  projectionSnapshots(limit = 100) {
    return Array.from(
      this.sql.exec('SELECT * FROM outbox ORDER BY rowid LIMIT ?', limit),
    ).map((row) => {
      const id = String(row.id),
        kind = String(row.kind),
        marker = String(row.data);
      let data = marker;
      let generation: number | null = null;
      if (kind === 'credential') {
        const value = z.object({ id: z.string() }).parse(JSON.parse(marker));
        data = JSON.stringify({
          ...this.key(value.id),
          hash: this.hashFor(value.id),
        });
        generation = Number(
          this.one('SELECT generation FROM quota_state WHERE scope=?', value.id)
            ?.generation ?? 0,
        );
      } else if (kind === 'usage') {
        const value = z
          .object({
            day: z.string(),
            keyId: z.string(),
            method: z.string(),
            reason: z.string(),
          })
          .parse(JSON.parse(marker));
        const current = this.one(
          'SELECT * FROM usage WHERE day=? AND keyId=? AND method=? AND reason=?',
          value.day,
          value.keyId,
          value.method,
          value.reason,
        );
        if (current) {
          const { generation: version, ...metrics } = current;
          generation = Number(version);
          data = JSON.stringify({
            ...metrics,
            pricingVersion: PRICING_VERSION,
          });
        }
      }
      return { id, kind, marker, data, generation };
    });
  }
  private deferProjection(id: string) {
    this.sql.exec(
      'UPDATE outbox SET rowid=(SELECT COALESCE(MAX(rowid),0)+1 FROM outbox) WHERE id=?',
      id,
    );
  }
  acknowledgeProjection(
    snapshot: ReturnType<ScopeStore['projectionSnapshots']>[number],
  ) {
    const value: unknown = JSON.parse(snapshot.marker);
    if (snapshot.kind === 'credential') {
      const key = z.object({ id: z.string() }).parse(value);
      if (
        Number(
          this.one('SELECT generation FROM quota_state WHERE scope=?', key.id)
            ?.generation ?? 0,
        ) !== snapshot.generation
      ) {
        this.deferProjection(snapshot.id);
        return;
      }
    } else if (snapshot.kind === 'usage') {
      const key = z
        .object({
          day: z.string(),
          keyId: z.string(),
          method: z.string(),
          reason: z.string(),
        })
        .parse(value);
      const current = this.one(
        'SELECT generation FROM usage WHERE day=? AND keyId=? AND method=? AND reason=?',
        key.day,
        key.keyId,
        key.method,
        key.reason,
      );
      if (
        (current ? Number(current.generation) : null) !== snapshot.generation
      ) {
        this.deferProjection(snapshot.id);
        return;
      }
    }
    if (
      !this.one(
        'DELETE FROM outbox WHERE id=? AND data=? RETURNING id',
        snapshot.id,
        snapshot.marker,
      )
    )
      this.deferProjection(snapshot.id);
  }
  usage(keyId?: string) {
    if (keyId) this.key(keyId);
    const settings = this.settings();
    const p = periods(Date.now(), settings.billingDay);
    const scope = keyId ?? 'global';
    const policy = keyId ? this.key(keyId).policy : settings;
    const dailyUsed = this.used(scope, 'day:' + p.day),
      monthlyUsed = this.used(scope, 'month:' + p.month);
    const totals = this.one(
      'SELECT COALESCE(SUM(requests),0) AS requests,COALESCE(SUM(credits),0) AS estimatedCredits,COALESCE(SUM(success),0) AS success,COALESCE(SUM(failed),0) AS failed,COALESCE(SUM(blocked),0) AS blocked,COALESCE(SUM(gatewayMs),0) AS gatewayMs,COALESCE(SUM(upstreamMs),0) AS upstreamMs FROM usage' +
        (keyId ? ' WHERE keyId=?' : ''),
      ...(keyId ? [keyId] : []),
    );
    const breakdown = Array.from(
      this.sql.exec(
        'SELECT * FROM usage' +
          (keyId ? ' WHERE keyId=?' : '') +
          ' ORDER BY day DESC LIMIT 2000',
        ...(keyId ? [keyId] : []),
      ),
    );
    return {
      pricingVersion: PRICING_VERSION,
      periods: p,
      dailyUsed,
      monthlyUsed,
      dailyBudget: policy.dailyCredits,
      monthlyBudget: policy.monthlyCredits,
      dailyRemaining:
        policy.dailyCredits === null
          ? null
          : Math.max(0, policy.dailyCredits - dailyUsed),
      monthlyRemaining:
        policy.monthlyCredits === null
          ? null
          : Math.max(0, policy.monthlyCredits - monthlyUsed),
      activeCredentials: this.list().filter(
        (k) =>
          k.status === 'active' &&
          (!k.policy.expiresAt || Date.parse(k.policy.expiresAt) > Date.now()),
      ).length,
      totals,
      breakdown,
    };
  }
}
