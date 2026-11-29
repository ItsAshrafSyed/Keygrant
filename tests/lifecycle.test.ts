import { expect, it } from 'vitest';
import {
  hashSecret,
  newSecret,
  policySchema,
} from '../packages/core/src/index';
import { store } from './helpers';
it('only stores hashes, rotates and revokes without changing identity', async () => {
  const s = store();
  const secret = newSecret();
  const hash = await hashSecret(secret);
  const p = policySchema.parse({
    name: 'test',
    methods: ['getBalance'],
    rps: 10,
    monthlyCredits: 100,
  });
  const key = s.create(p, hash);
  expect(JSON.stringify(s.list())).not.toContain(hash);
  expect(s.authenticate(hash).id).toBe(key.id);
  const next = await hashSecret(newSecret());
  s.rotate(key.id, next);
  expect(() => s.authenticate(hash)).toThrow('invalid_credential');
  expect(s.authenticate(next).id).toBe(key.id);
  s.revoke(key.id);
  expect(() => s.authenticate(next)).toThrow('key_revoked');
  expect(() => s.rotate(key.id, hash)).toThrow('key_revoked');
});
it('rejects expired credentials and invalid policies', () => {
  const s = store();
  s.create(
    policySchema.parse({
      name: 'expired',
      methods: ['getBalance'],
      rps: 1,
      dailyCredits: 1,
      expiresAt: '2020-01-01T00:00:00.000Z',
    }),
    'hash',
  );
  expect(() => s.authenticate('hash')).toThrow('key_expired');
  expect(() =>
    s.create({ ...s.list()[0].policy, methods: ['unknown'] }, 'x'),
  ).toThrow();
});
