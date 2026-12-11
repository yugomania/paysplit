import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { Pool } from 'pg';
import {
  auditLogs,
  db,
  goalWallets,
  ledgerAccounts,
  ledgerEntries,
  ledgerTransactions,
  users,
  withAdminTx,
  withTenantTx,
} from '../src/server/db';

const hasDb = Boolean(process.env.DATABASE_URL && process.env.DATABASE_URL.includes('paysplit_runtime'));

describe.skipIf(!hasDb)('Phase C: Restricted DB Runtime Security & Ledger Invariants', () => {
  const userA = '11111111-1111-4111-8111-111111111111';
  const userB = '22222222-2222-4222-8222-222222222222';
  let walletAId = '';
  let ledgerTxId = '';
  let ledgerEntryId = '';
  let auditId = '';

  beforeAll(async () => {
    // Seed test users (idempotent)
    await db
      .insert(users)
      .values([
        { id: userA, email: 'rls-a@test.local', passwordHash: 'x', firstName: 'A', lastName: 'User', role: 'USER' },
        { id: userB, email: 'rls-b@test.local', passwordHash: 'x', firstName: 'B', lastName: 'User', role: 'USER' },
      ])
      .onConflictDoNothing();

    await withTenantTx(userA, async (tx) => {
      const [w] = await tx
        .insert(goalWallets)
        .values({ userId: userA, name: 'A Savings', category: 'Savings' })
        .returning({ id: goalWallets.id });
      walletAId = w!.id;
    });

    const [aud] = await db
      .insert(auditLogs)
      .values({ actorUserId: userA, action: 'DB_SEC_TEST' })
      .returning({ id: auditLogs.id });
    auditId = aud!.id;

    // Insert a valid balanced ledger transaction
    await db.transaction(async (tx) => {
      const [acc1] = await tx
        .insert(ledgerAccounts)
        .values({ kind: 'PROVIDER_CLEARING', userId: null, subId: null, currency: 'NGN' })
        .onConflictDoNothing()
        .returning({ id: ledgerAccounts.id });
      const a1 =
        acc1?.id ??
        (
          await tx
            .select({ id: ledgerAccounts.id })
            .from(ledgerAccounts)
            .where(eq(ledgerAccounts.kind, 'PROVIDER_CLEARING'))
            .limit(1)
        )[0]!.id;

      const [acc2] = await tx
        .insert(ledgerAccounts)
        .values({ kind: 'USER_SALARY', userId: userA, subId: null, currency: 'NGN' })
        .onConflictDoNothing()
        .returning({ id: ledgerAccounts.id });
      const a2 =
        acc2?.id ??
        (
          await tx
            .select({ id: ledgerAccounts.id })
            .from(ledgerAccounts)
            .where(eq(ledgerAccounts.userId, userA))
            .limit(1)
        )[0]!.id;

      const ref = `dbsec_${Date.now()}`;
      const [ltx] = await tx
        .insert(ledgerTransactions)
        .values({ reference: ref, kind: 'SALARY_RECEIVED', userId: userA, description: 'test' })
        .returning({ id: ledgerTransactions.id });
      ledgerTxId = ltx!.id;

      const [le] = await tx
        .insert(ledgerEntries)
        .values([
          { transactionId: ledgerTxId, accountId: a1, direction: 'DEBIT', amount: 500n },
          { transactionId: ledgerTxId, accountId: a2, direction: 'CREDIT', amount: 500n },
        ])
        .returning({ id: ledgerEntries.id });
      ledgerEntryId = le!.id;
    });
  });

  afterAll(async () => {
    const migUrl = process.env.DATABASE_MIGRATION_URL;
    if (migUrl) {
      const ownerPool = new Pool({ connectionString: migUrl });
      await ownerPool.query(`DELETE FROM goal_wallets WHERE id = $1`, [walletAId]);
      await ownerPool.end();
    }
  });

  it('verifies runtime role is paysplit_runtime without BYPASSRLS, SUPERUSER, or DDL privileges', async () => {
    const res = await db.execute(
      sql`SELECT current_user, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb FROM pg_roles WHERE rolname = current_user`,
    );
    const row = res.rows[0] as Record<string, unknown>;
    expect(row.current_user).toBe('paysplit_runtime');
    expect(row.rolsuper).toBe(false);
    expect(row.rolbypassrls).toBe(false);
    expect(row.rolcreaterole).toBe(false);
    expect(row.rolcreatedb).toBe(false);

    await expect(db.execute(sql`CREATE TABLE evil_table (id int)`)).rejects.toThrow();
    await expect(db.execute(sql`ALTER TABLE goal_wallets DISABLE ROW LEVEL SECURITY`)).rejects.toThrow();
  });

  it('prevents runtime role from updating or deleting ledger_entries, ledger_transactions, and audit_logs', async () => {
    await expect(
      db.update(ledgerEntries).set({ amount: 999n }).where(eq(ledgerEntries.id, ledgerEntryId)),
    ).rejects.toThrow();
    await expect(db.delete(ledgerEntries).where(eq(ledgerEntries.id, ledgerEntryId))).rejects.toThrow();
    await expect(db.delete(ledgerTransactions).where(eq(ledgerTransactions.id, ledgerTxId))).rejects.toThrow();
    await expect(db.delete(auditLogs).where(eq(auditLogs.id, auditId))).rejects.toThrow();
  });

  it('enforces RLS isolation: User B cannot read or write User A wallets, and pooled connections isolate context on failure', async () => {
    const seenByB = await withTenantTx(userB, async (tx) => {
      return tx.select().from(goalWallets).where(eq(goalWallets.id, walletAId));
    });
    expect(seenByB).toHaveLength(0);

    // Cross-tenant write (UPDATE, INSERT-for-userA) blocked under User B context
    const updatedByB = await withTenantTx(userB, async (tx) => {
      return tx
        .update(goalWallets)
        .set({ name: 'Hijacked' })
        .where(eq(goalWallets.id, walletAId))
        .returning({ id: goalWallets.id });
    });
    expect(updatedByB).toHaveLength(0);

    await expect(
      withTenantTx(userB, async (tx) => {
        await tx.insert(goalWallets).values({ userId: userA, name: 'Spoofed', category: 'Savings' });
      }),
    ).rejects.toThrow();

    // Transaction failure inside User A context must not leak tenant context to the next pooled query
    await expect(
      withTenantTx(userA, async () => {
        throw new Error('Simulated mid-transaction failure');
      }),
    ).rejects.toThrow('Simulated mid-transaction failure');

    // Next pooled query with no tenant context must also see 0 rows and empty settings
    const seenNoTenant = await db.select().from(goalWallets).where(eq(goalWallets.id, walletAId));
    expect(seenNoTenant).toHaveLength(0);
    const ctxCheck = await db.execute(
      sql`SELECT current_setting('app.current_user_id', true) AS uid, current_setting('app.is_admin', true) AS adm`,
    );
    expect((ctxCheck.rows[0] as { uid: string | null }).uid || '').toBe('');
    expect((ctxCheck.rows[0] as { adm: string | null }).adm || '').toBe('');

    // Explicit admin context can inspect across tenants
    const seenByAdmin = await withAdminTx(async (tx) => {
      return tx.select().from(goalWallets).where(eq(goalWallets.id, walletAId));
    });
    expect(seenByAdmin).toHaveLength(1);
  });

  it('rejects empty, incomplete, and unbalanced ledger postings via deferred constraint triggers', async () => {
    // Empty posting (0 entries)
    await expect(
      db.transaction(async (tx) => {
        await tx.insert(ledgerTransactions).values({
          reference: `empty_${Date.now()}`,
          kind: 'TEST',
          userId: userA,
          description: 'empty posting',
        });
      }),
    ).rejects.toThrow();

    // Incomplete / unbalanced posting (1 DEBIT entry)
    await expect(
      db.transaction(async (tx) => {
        const [acc] = await tx
          .select({ id: ledgerAccounts.id })
          .from(ledgerAccounts)
          .where(eq(ledgerAccounts.kind, 'PROVIDER_CLEARING'))
          .limit(1);
        const [ltx] = await tx
          .insert(ledgerTransactions)
          .values({ reference: `unbal_${Date.now()}`, kind: 'TEST', userId: userA, description: 'unbalanced' })
          .returning({ id: ledgerTransactions.id });
        await tx.insert(ledgerEntries).values({
          transactionId: ltx!.id,
          accountId: acc!.id,
          direction: 'DEBIT',
          amount: 100n,
        });
      }),
    ).rejects.toThrow();
  });
});
