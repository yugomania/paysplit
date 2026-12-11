import { drizzle } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import { Pool } from 'pg';
import * as schema from './schema';

const globalForDb = globalThis as unknown as { pool?: Pool };

export function getPool(): Pool {
  if (!globalForDb.pool) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error('DATABASE_URL is not set');
    globalForDb.pool = new Pool({ connectionString: url, max: 5 });
  }
  return globalForDb.pool;
}

export const db = drizzle(getPool(), { schema });
export type DbTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Runs a callback inside a transaction with RLS tenant context scoped strictly
 * via SET LOCAL (never leaks across pooled connections).
 */
export async function withTenantTx<T>(userId: string, fn: (tx: DbTx) => Promise<T>): Promise<T> {
  if (!UUID_RE.test(userId)) throw new Error('Invalid tenant userId');
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.is_admin', 'false', true), set_config('app.current_user_id', ${userId}, true)`);
    return fn(tx);
  });
}

/**
 * Runs a callback inside a transaction with explicit admin RLS context scoped via SET LOCAL.
 */
export async function withAdminTx<T>(fn: (tx: DbTx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.is_admin', 'true', true), set_config('app.current_user_id', '', true)`);
    return fn(tx);
  });
}

export * from './schema';
