import { DatabaseSync } from 'node:sqlite';
import { ScopeStore } from '../apps/gateway/src/store';
export function store(db = new DatabaseSync(':memory:')) {
  return new ScopeStore(
    {
      exec(query, ...args) {
        if (!args.length && !/^\s*(SELECT|PRAGMA)/i.test(query)) {
          db.exec(query);
          return [];
        }
        return db.prepare(query).all(...args);
      },
    },
    (fn) => {
      db.exec('BEGIN');
      try {
        const value = fn();
        db.exec('COMMIT');
        return value;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
  );
}
