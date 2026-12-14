import 'server-only';
import crypto from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { planSplit, type SplitRule as CoreRule } from '@paysplit/core';
import { beneficiaries, goalWallets, splitRules, withTenantTx } from './db';
import { getUserBalances } from './ledger-service';
import { AppError } from './http';

function getPreviewSecret(): string {
  return process.env.SESSION_SECRET || 'dev-preview-secret-change-in-prod';
}

function signPayload(payloadB64: string): string {
  return crypto.createHmac('sha256', getPreviewSecret()).update(payloadB64).digest('hex');
}

export async function buildRunNowPreview(userId: string) {
  return withTenantTx(userId, async (tx) => {
    const { salaryAvailableMinor } = await getUserBalances(tx, userId);
    const activeRules = await tx
      .select()
      .from(splitRules)
      .where(and(eq(splitRules.userId, userId), eq(splitRules.status, 'ACTIVE')));

    const wallets = await tx
      .select()
      .from(goalWallets)
      .where(and(eq(goalWallets.userId, userId), isNull(goalWallets.deletedAt)));
    const bens = await tx
      .select()
      .from(beneficiaries)
      .where(and(eq(beneficiaries.userId, userId), isNull(beneficiaries.deletedAt)));

    const wMap = new Map(wallets.map((w) => [w.id, w.name]));
    const bMap = new Map(bens.map((b) => [b.id, b.name]));
    const rMap = new Map(activeRules.map((r) => [r.id, r.name]));

    const coreRules: CoreRule[] = activeRules.map((r) => ({
      id: r.id,
      name: r.name,
      destinationType: r.destinationType,
      destinationId: r.destinationId,
      method: r.method,
      value: r.value,
      priority: r.priority,
      createdAt: r.createdAt,
    }));

    const plan = planSplit({
      salary: salaryAvailableMinor,
      available: salaryAvailableMinor,
      rules: coreRules,
    });

    const rulesSignature = crypto
      .createHash('sha256')
      .update(
        activeRules
          .map((r) => `${r.id}:${r.method}:${r.value.toString()}:${r.priority}:${r.destinationId}`)
          .sort()
          .join('|'),
      )
      .digest('hex');

    const expiresAt = Date.now() + 10 * 60 * 1000;
    const payloadB64 = Buffer.from(
      JSON.stringify({
        userId,
        availableMinor: salaryAvailableMinor.toString(),
        rulesSignature,
        expiresAt,
      }),
      'utf8',
    ).toString('base64url');
    const previewToken = `${payloadB64}.${signPayload(payloadB64)}`;

    return {
      availableMinor: salaryAvailableMinor.toString(),
      totalPlannedMinor: plan.totalPlanned.toString(),
      remainingMinor: plan.remaining.toString(),
      previewToken,
      previewExpiresAt: new Date(expiresAt).toISOString(),
      rulesSignature,
      items: plan.items.map((i) => ({
        ruleId: i.ruleId,
        ruleName: rMap.get(i.ruleId) ?? 'Rule',
        destinationType: i.destinationType,
        destinationLabel:
          i.destinationType === 'WALLET'
            ? (wMap.get(i.destinationId) ?? 'Wallet')
            : (bMap.get(i.destinationId) ?? 'Beneficiary'),
        priority: i.priority,
        requestedMinor: i.requested.toString(),
        status: i.status,
      })),
    };
  });
}

export async function assertFreshRunNowPreview(userId: string, previewToken: string): Promise<void> {
  const parts = previewToken.split('.');
  if (parts.length !== 2) {
    throw new AppError(400, 'invalid_preview_token', 'Invalid split preview token.');
  }
  const [payloadB64, sig] = parts as [string, string];
  const expectedSig = signPayload(payloadB64);
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw new AppError(400, 'invalid_preview_token', 'Invalid split preview token.');
  }

  let parsed: { userId: string; availableMinor: string; rulesSignature: string; expiresAt: number };
  try {
    parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch {
    throw new AppError(400, 'invalid_preview_token', 'Malformed split preview token.');
  }

  if (parsed.userId !== userId) {
    throw new AppError(403, 'forbidden', 'Preview token does not belong to the authenticated user.');
  }
  if (Date.now() > parsed.expiresAt) {
    throw new AppError(409, 'preview_expired', 'Split preview has expired. Please preview again before executing.');
  }

  const current = await buildRunNowPreview(userId);
  if (current.availableMinor !== parsed.availableMinor || current.rulesSignature !== parsed.rulesSignature) {
    throw new AppError(
      409,
      'preview_stale',
      'Available salary balance or active split rules changed since preview. Please refresh preview.',
    );
  }
}
