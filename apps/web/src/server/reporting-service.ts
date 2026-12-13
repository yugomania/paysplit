import 'server-only';
import { and, desc, eq, gte, lte, sql } from 'drizzle-orm';
import { formatNaira } from '@paysplit/core';
import {
  beneficiaries,
  goalWallets,
  ledgerAccounts,
  ledgerEntries,
  ledgerTransactions,
  salaryCredits,
  splitExecutions,
  transfers,
  withTenantTx,
} from './db';

export type UnifiedTxType =
  | 'SALARY_RECEIVED'
  | 'WALLET_ALLOCATION'
  | 'WALLET_TO_SALARY'
  | 'BENEFICIARY_TRANSFER'
  | 'TRANSFER_REVERSAL';

export type UnifiedTxStatus = 'SUCCEEDED' | 'PENDING' | 'PROCESSING' | 'UNCERTAIN' | 'FAILED' | 'REVERSED';

export interface UnifiedTransactionDto {
  id: string;
  reference: string;
  type: UnifiedTxType;
  description: string;
  source: string;
  destination: string;
  walletId: string | null;
  beneficiaryId: string | null;
  amountMinor: string;
  feeMinor: string;
  currency: string;
  status: UnifiedTxStatus;
  providerReference: string | null;
  executionId: string | null;
  failureReason: string | null;
  nextStep: string | null;
  createdAt: string;
}

export function escapeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const trimmedStart = raw.replace(/^[\s]+/, '');
  const safe = /^[=+\-@\t\r]/.test(trimmedStart) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export async function listUserTransactions(
  userId: string,
  filters: {
    type?: string;
    status?: string;
    walletId?: string;
    beneficiaryId?: string;
    from?: Date;
    to?: Date;
    q?: string;
    page?: number;
    limit?: number;
  },
): Promise<{
  items: UnifiedTransactionDto[];
  total: number;
  page: number;
  limit: number;
}> {
  const page = Math.max(1, filters.page ?? 1);
  const limit = Math.min(100, Math.max(1, filters.limit ?? 20));

  const all = await withTenantTx(userId, async (tx) => {
    const wallets = await tx.select().from(goalWallets).where(eq(goalWallets.userId, userId));
    const bens = await tx.select().from(beneficiaries).where(eq(beneficiaries.userId, userId));
    const wMap = new Map(wallets.map((w) => [w.id, w.name]));
    const bMap = new Map(bens.map((b) => [b.id, b]));

    const credits = await tx
      .select()
      .from(salaryCredits)
      .where(eq(salaryCredits.userId, userId))
      .orderBy(desc(salaryCredits.createdAt));

    const execs = await tx
      .select({ id: splitExecutions.id, salaryCreditId: splitExecutions.salaryCreditId })
      .from(splitExecutions)
      .where(eq(splitExecutions.userId, userId));
    const execByCredit = new Map(execs.filter((e) => e.salaryCreditId).map((e) => [e.salaryCreditId!, e.id]));

    const ledgerRows = await tx
      .select()
      .from(ledgerTransactions)
      .where(eq(ledgerTransactions.userId, userId))
      .orderBy(desc(ledgerTransactions.createdAt));

    const ledgerEntryRows =
      ledgerRows.length > 0
        ? await tx
            .select({
              transactionId: ledgerEntries.transactionId,
              direction: ledgerEntries.direction,
              amount: ledgerEntries.amount,
              kind: ledgerAccounts.kind,
              subId: ledgerAccounts.subId,
            })
            .from(ledgerEntries)
            .innerJoin(ledgerAccounts, eq(ledgerEntries.accountId, ledgerAccounts.id))
            .where(eq(ledgerAccounts.userId, userId))
        : [];

    const entryByTx = new Map<string, typeof ledgerEntryRows>();
    for (const e of ledgerEntryRows) {
      const list = entryByTx.get(e.transactionId) ?? [];
      list.push(e);
      entryByTx.set(e.transactionId, list);
    }

    const transferRows = await tx
      .select()
      .from(transfers)
      .where(eq(transfers.userId, userId))
      .orderBy(desc(transfers.createdAt));

    const items: UnifiedTransactionDto[] = [];

    for (const c of credits) {
      items.push({
        id: c.id,
        reference: `sal_${c.id}`,
        type: 'SALARY_RECEIVED',
        description: `Salary received (${c.providerTxRef})`,
        source: 'External Bank Transfer',
        destination: 'PaySplit Salary Account',
        walletId: null,
        beneficiaryId: null,
        amountMinor: c.netMinor.toString(),
        feeMinor: c.feeMinor.toString(),
        currency: c.currency,
        status: 'SUCCEEDED',
        providerReference: c.providerTxRef,
        executionId: execByCredit.get(c.id) ?? null,
        failureReason: null,
        nextStep: null,
        createdAt: c.createdAt.toISOString(),
      });
    }

    for (const lt of ledgerRows) {
      const meta = (lt.metadata ?? {}) as { walletId?: string; executionId?: string };
      const entries = entryByTx.get(lt.id) ?? [];
      const walletEntry = entries.find((e) => e.kind === 'USER_WALLET');
      const wId = meta.walletId ?? walletEntry?.subId ?? null;
      const wName = wId ? (wMap.get(wId) ?? 'Savings Wallet') : 'Savings Wallet';

      if (lt.kind === 'WALLET_ALLOCATION') {
        const amt = walletEntry?.amount ?? entries[0]?.amount ?? 0n;
        items.push({
          id: lt.id,
          reference: lt.reference,
          type: 'WALLET_ALLOCATION',
          description: lt.description,
          source: 'PaySplit Salary Account',
          destination: wName,
          walletId: wId,
          beneficiaryId: null,
          amountMinor: amt.toString(),
          feeMinor: '0',
          currency: 'NGN',
          status: 'SUCCEEDED',
          providerReference: null,
          executionId: meta.executionId ?? null,
          failureReason: null,
          nextStep: null,
          createdAt: lt.createdAt.toISOString(),
        });
      } else if (lt.kind === 'WALLET_TO_SALARY') {
        const amt = walletEntry?.amount ?? entries[0]?.amount ?? 0n;
        items.push({
          id: lt.id,
          reference: lt.reference,
          type: 'WALLET_TO_SALARY',
          description: lt.description,
          source: wName,
          destination: 'PaySplit Salary Account',
          walletId: wId,
          beneficiaryId: null,
          amountMinor: amt.toString(),
          feeMinor: '0',
          currency: 'NGN',
          status: 'SUCCEEDED',
          providerReference: null,
          executionId: null,
          failureReason: null,
          nextStep: null,
          createdAt: lt.createdAt.toISOString(),
        });
      }
    }

    for (const tr of transferRows) {
      const ben = bMap.get(tr.beneficiaryId);
      const masked = ben ? `${ben.name} (${ben.bankName} ******${ben.accountLast4})` : 'External Beneficiary';
      const mappedStatus: UnifiedTxStatus =
        tr.status === 'QUEUED'
          ? 'PENDING'
          : (tr.status as UnifiedTxStatus);

      items.push({
        id: tr.id,
        reference: tr.reference,
        type: tr.status === 'REVERSED' ? 'TRANSFER_REVERSAL' : 'BENEFICIARY_TRANSFER',
        description: `Transfer to ${ben?.name ?? 'Beneficiary'}`,
        source: 'PaySplit Salary Account',
        destination: masked,
        walletId: null,
        beneficiaryId: tr.beneficiaryId,
        amountMinor: tr.amountMinor.toString(),
        feeMinor: tr.feeMinor.toString(),
        currency: tr.currency,
        status: mappedStatus,
        providerReference: tr.providerTransferId ?? tr.reference,
        executionId: tr.executionItemId ?? null,
        failureReason: tr.failureReason,
        nextStep:
          mappedStatus === 'UNCERTAIN' || mappedStatus === 'PENDING' || mappedStatus === 'PROCESSING'
            ? 'Awaiting provider confirmation and automatic reconciliation.'
            : mappedStatus === 'FAILED'
              ? 'Funds were returned to your salary account.'
              : null,
        createdAt: tr.createdAt.toISOString(),
      });
    }

    items.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return items;
  });

  const qLower = filters.q?.trim().toLowerCase();
  const filtered = all.filter((item) => {
    if (filters.type && item.type !== filters.type) return false;
    if (filters.status && item.status !== filters.status) return false;
    if (filters.walletId && item.walletId !== filters.walletId) return false;
    if (filters.beneficiaryId && item.beneficiaryId !== filters.beneficiaryId) return false;
    const ts = new Date(item.createdAt).getTime();
    if (filters.from && ts < filters.from.getTime()) return false;
    if (filters.to && ts > filters.to.getTime()) return false;
    if (qLower) {
      const hay = `${item.reference} ${item.description} ${item.destination} ${item.providerReference ?? ''}`.toLowerCase();
      if (!hay.includes(qLower)) return false;
    }
    return true;
  });

  const total = filtered.length;
  const start = (page - 1) * limit;
  return {
    items: filtered.slice(start, start + limit),
    total,
    page,
    limit,
  };
}

export async function getUserTransactionById(userId: string, idOrRef: string): Promise<UnifiedTransactionDto | null> {
  const { items } = await listUserTransactions(userId, { page: 1, limit: 100 });
  return items.find((i) => i.id === idOrRef || i.reference === idOrRef) ?? null;
}

export interface StatementData {
  userId: string;
  from: string;
  to: string;
  currency: string;
  openingBalanceMinor: string;
  totalCreditsMinor: string;
  totalDebitsMinor: string;
  closingBalanceMinor: string;
  salaryOpeningMinor: string;
  salaryClosingMinor: string;
  walletsOpeningMinor: string;
  walletsClosingMinor: string;
  postedMovements: Array<{
    date: string;
    reference: string;
    kind: string;
    description: string;
    creditMinor: string;
    debitMinor: string;
    status: 'POSTED';
  }>;
  pendingOrFailedTransfers: Array<{
    date: string;
    reference: string;
    description: string;
    amountMinor: string;
    status: string;
    failureReason: string | null;
  }>;
}

export async function buildAccountStatement(userId: string, from: Date, to: Date): Promise<StatementData> {
  return withTenantTx(userId, async (tx) => {
    const accounts = await tx
      .select()
      .from(ledgerAccounts)
      .where(and(eq(ledgerAccounts.userId, userId), sql`${ledgerAccounts.kind} IN ('USER_SALARY', 'USER_WALLET')`));

    const acctKindById = new Map(accounts.map((a) => [a.id, a.kind]));
    const acctIds = accounts.map((a) => a.id);

    let salaryOpening = 0n;
    let walletsOpening = 0n;
    let salaryDelta = 0n;
    let walletsDelta = 0n;
    let totalCredits = 0n;
    let totalDebits = 0n;

    const postedMovements: StatementData['postedMovements'] = [];

    if (acctIds.length > 0) {
      const allEntries = await tx
        .select({
          txId: ledgerTransactions.id,
          ref: ledgerTransactions.reference,
          kind: ledgerTransactions.kind,
          description: ledgerTransactions.description,
          createdAt: ledgerTransactions.createdAt,
          accountId: ledgerEntries.accountId,
          direction: ledgerEntries.direction,
          amount: ledgerEntries.amount,
        })
        .from(ledgerEntries)
        .innerJoin(ledgerTransactions, eq(ledgerEntries.transactionId, ledgerTransactions.id))
        .where(
          and(
            eq(ledgerTransactions.userId, userId),
            lte(ledgerTransactions.createdAt, to),
          ),
        )
        .orderBy(desc(ledgerTransactions.createdAt));

      const txAgg = new Map<
        string,
        {
          date: Date;
          ref: string;
          kind: string;
          description: string;
          credit: bigint;
          debit: bigint;
        }
      >();

      for (const row of allEntries) {
        const acctKind = acctKindById.get(row.accountId);
        if (!acctKind) continue;
        const signed = row.direction === 'CREDIT' ? row.amount : -row.amount;

        if (row.createdAt < from) {
          if (acctKind === 'USER_SALARY') salaryOpening += signed;
          else walletsOpening += signed;
        } else {
          if (acctKind === 'USER_SALARY') salaryDelta += signed;
          else walletsDelta += signed;

          const existing = txAgg.get(row.txId) ?? {
            date: row.createdAt,
            ref: row.ref,
            kind: row.kind,
            description: row.description,
            credit: 0n,
            debit: 0n,
          };
          if (row.direction === 'CREDIT') existing.credit += row.amount;
          else existing.debit += row.amount;
          txAgg.set(row.txId, existing);
        }
      }

      for (const agg of txAgg.values()) {
        const net = agg.credit - agg.debit;
        const rowCredit = net > 0n ? net : 0n;
        const rowDebit = net < 0n ? -net : 0n;
        totalCredits += rowCredit;
        totalDebits += rowDebit;
        postedMovements.push({
          date: agg.date.toISOString(),
          reference: agg.ref,
          kind: agg.kind,
          description: agg.description,
          creditMinor: rowCredit.toString(),
          debitMinor: rowDebit.toString(),
          status: 'POSTED',
        });
      }
    }

    const opening = salaryOpening + walletsOpening;
    const closing = opening + totalCredits - totalDebits;

    const nonPostedTransfers = await tx
      .select()
      .from(transfers)
      .where(
        and(
          eq(transfers.userId, userId),
          gte(transfers.createdAt, from),
          lte(transfers.createdAt, to),
          sql`${transfers.status} IN ('QUEUED', 'UNCERTAIN', 'PENDING', 'PROCESSING', 'FAILED')`,
        ),
      )
      .orderBy(desc(transfers.createdAt));

    return {
      userId,
      from: from.toISOString(),
      to: to.toISOString(),
      currency: 'NGN',
      openingBalanceMinor: opening.toString(),
      totalCreditsMinor: totalCredits.toString(),
      totalDebitsMinor: totalDebits.toString(),
      closingBalanceMinor: closing.toString(),
      salaryOpeningMinor: salaryOpening.toString(),
      salaryClosingMinor: (salaryOpening + salaryDelta).toString(),
      walletsOpeningMinor: walletsOpening.toString(),
      walletsClosingMinor: (walletsOpening + walletsDelta).toString(),
      postedMovements,
      pendingOrFailedTransfers: nonPostedTransfers.map((t) => ({
        date: t.createdAt.toISOString(),
        reference: t.reference,
        description: `Beneficiary transfer (${t.reference})`,
        amountMinor: t.amountMinor.toString(),
        status: t.status,
        failureReason: t.failureReason,
      })),
    };
  });
}

export function statementToCsv(stmt: StatementData): string {
  const lines: string[] = [];
  lines.push(['Section', 'Date', 'Reference', 'Type/Status', 'Description', 'Credit (NGN)', 'Debit (NGN)'].map(escapeCsvCell).join(','));
  lines.push(
    [
      'SUMMARY',
      stmt.from,
      'OPENING_BALANCE',
      'POSTED',
      'Opening Balance (Salary + Wallets)',
      formatNaira(BigInt(stmt.openingBalanceMinor)),
      '',
    ]
      .map(escapeCsvCell)
      .join(','),
  );

  for (const m of stmt.postedMovements) {
    lines.push(
      [
        'POSTED',
        m.date,
        m.reference,
        m.kind,
        m.description,
        BigInt(m.creditMinor) > 0n ? formatNaira(BigInt(m.creditMinor)) : '0.00',
        BigInt(m.debitMinor) > 0n ? formatNaira(BigInt(m.debitMinor)) : '0.00',
      ]
        .map(escapeCsvCell)
        .join(','),
    );
  }

  lines.push(
    [
      'SUMMARY',
      stmt.to,
      'CLOSING_BALANCE',
      'POSTED',
      'Closing Balance (Opening + Credits - Debits)',
      formatNaira(BigInt(stmt.closingBalanceMinor)),
      '',
    ]
      .map(escapeCsvCell)
      .join(','),
  );

  for (const p of stmt.pendingOrFailedTransfers) {
    lines.push(
      [
        'NON_POSTED',
        p.date,
        p.reference,
        p.status,
        `${p.description}${p.failureReason ? ` (${p.failureReason})` : ''}`,
        '',
        formatNaira(BigInt(p.amountMinor)),
      ]
        .map(escapeCsvCell)
        .join(','),
    );
  }

  return lines.join('\r\n');
}
