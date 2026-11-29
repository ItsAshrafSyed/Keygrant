import { DatabaseSync } from 'node:sqlite';
import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';

it('applies the deployment projection schema idempotently with indexed views and kind validation', async () => {
  const db = new DatabaseSync(':memory:');
  try {
    const schema = await readFile(
      new URL(
        '../apps/gateway/migrations/0001_projections.sql',
        import.meta.url,
      ),
      'utf8',
    );
    for (let pass = 0; pass < 2; pass++)
      for (const statement of schema
        .split(';')
        .map((value) => value.trim())
        .filter(Boolean))
        db.prepare(statement).run();
    const id = crypto.randomUUID();
    db.prepare('INSERT INTO projections VALUES(?,?,?)').run(
      'credential:' + id,
      'credential',
      JSON.stringify({
        id,
        hash: 'secure-hash',
        policy: { methods: ['getBalance'] },
        status: 'revoked',
      }),
    );
    expect(
      db.prepare('SELECT id,credential_hash,status FROM credentials').get(),
    ).toMatchObject({ id, credential_hash: 'secure-hash', status: 'revoked' });
    db.prepare('INSERT INTO projections VALUES(?,?,?)').run(
      'audit-row',
      'audit',
      JSON.stringify({
        id: 'audit-event',
        at: '2026-11-29T00:00:00.000Z',
        action: 'credential.revoke',
        target: id,
      }),
    );
    expect(
      db.prepare('SELECT id,action,target FROM audit_logs').get(),
    ).toMatchObject({
      id: 'audit-event',
      action: 'credential.revoke',
      target: id,
    });
    expect(
      db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type='index' AND name='projections_kind'",
        )
        .get(),
    ).toMatchObject({ name: 'projections_kind' });
    expect(() =>
      db
        .prepare('INSERT INTO projections VALUES(?,?,?)')
        .run('unknown', 'payload', '{}'),
    ).toThrow();
    expect(() =>
      db
        .prepare('INSERT INTO projections VALUES(?,?,?)')
        .run('bad-json', 'usage', 'not-json'),
    ).toThrow();
    expect(
      db.prepare('SELECT COUNT(*) AS n FROM aggregated_usage').get(),
    ).toMatchObject({ n: 0 });
  } finally {
    db.close();
  }
});
