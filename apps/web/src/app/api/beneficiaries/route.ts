import { z } from 'zod';
import { and, desc, eq, isNull, ne } from 'drizzle-orm';
import { nairaToKobo, percentToBasisPoints } from '@paysplit/core';
import { beneficiaries, splitRules, withTenantTx } from '@/server/db';
import { encryptString } from '@/server/crypto';
import { assertCsrf, requireVerifiedUser, writeAuditLog } from '@/server/auth';
import { AppError, jsonError, jsonOk, parseJsonBody } from '@/server/http';
import { resolveSyntheticBeneficiaryFixture } from '@/server/providers/dev-beneficiary-simulator';
import { getPaymentProvider } from '@/server/providers/payment';

export const runtime = 'nodejs';

const OptionalRuleSchema = z.object({
  name: z.string().trim().min(1, 'Rule name is required').max(80),
  method: z.enum(['FIXED', 'PERCENTAGE']),
  allocationValue: z.string().trim().min(1, 'Allocation value is required'),
  priority: z.number().int().min(1).max(10),
  activate: z.boolean().optional(),
});

const CreateBeneficiarySchema = z.object({
  name: z.string().trim().min(1, 'Beneficiary name is required').max(80),
  category: z.enum(['Family', 'Personal', 'Rent', 'Utilities', 'Education', 'Bills', 'Other']),
  bankCode: z.string().trim().min(1, 'Bank is required'),
  bankName: z.string().trim().min(1, 'Bank name is required'),
  accountNumber: z.string().trim().regex(/^\d{10}$/, 'Account number must be 10 digits'),
  narration: z.string().trim().max(120).optional(),
  rule: OptionalRuleSchema.optional(),
});

export async function GET() {
  try {
    const user = await requireVerifiedUser();
    const { rows, rules } = await withTenantTx(user.id, async (tx) => {
      const bRows = await tx
        .select()
        .from(beneficiaries)
        .where(and(eq(beneficiaries.userId, user.id), isNull(beneficiaries.deletedAt)))
        .orderBy(desc(beneficiaries.createdAt));
      const rRows = await tx
        .select()
        .from(splitRules)
        .where(
          and(
            eq(splitRules.userId, user.id),
            eq(splitRules.destinationType, 'BENEFICIARY'),
            ne(splitRules.status, 'DELETED'),
          ),
        );
      return { rows: bRows, rules: rRows };
    });

    const ruleByBen = new Map(rules.map((r) => [r.destinationId, r]));

    return jsonOk(
      rows.map((b) => {
        const linked = ruleByBen.get(b.id);
        return {
          id: b.id,
          name: b.name,
          category: b.category,
          bankCode: b.bankCode,
          bankName: b.bankName,
          maskedAccountNumber: `******${b.accountLast4}`,
          accountName: b.accountName,
          narration: b.narration,
          linkedRule: linked
            ? {
                id: linked.id,
                name: linked.name,
                method: linked.method,
                value: linked.value.toString(),
                priority: linked.priority,
                status: linked.status,
              }
            : null,
          createdAt: b.createdAt,
        };
      }),
    );
  } catch (err) {
    return jsonError(err);
  }
}

export async function POST(req: Request) {
  try {
    await assertCsrf(req);
    const user = await requireVerifiedUser();
    const body = await parseJsonBody(req, CreateBeneficiarySchema);

    let ruleValue: bigint | null = null;
    if (body.rule) {
      if (body.rule.activate && user.kycStatus !== 'APPROVED') {
        throw new AppError(403, 'kyc_required', 'KYC must be approved before activating a split rule.');
      }
      try {
        ruleValue =
          body.rule.method === 'FIXED'
            ? nairaToKobo(body.rule.allocationValue)
            : BigInt(percentToBasisPoints(body.rule.allocationValue));
        if (ruleValue <= 0n) throw new Error('Must be > 0');
      } catch {
        throw new AppError(400, 'validation_failed', 'Invalid split rule allocation value.');
      }
    }

    let resolvedName: string;
    try {
      const res = await getPaymentProvider().resolveBankAccount(body.bankCode, body.accountNumber);
      resolvedName = res.accountName;
    } catch {
      const fixture = resolveSyntheticBeneficiaryFixture(body.bankCode, body.accountNumber);
      if (fixture) {
        resolvedName = fixture.accountName;
      } else {
        throw new AppError(400, 'invalid_bank_account', 'Could not verify bank account details with provider.');
      }
    }

    const { created, createdRule } = await withTenantTx(user.id, async (tx) => {
      const [row] = await tx
        .insert(beneficiaries)
        .values({
          userId: user.id,
          name: body.name,
          category: body.category,
          bankCode: body.bankCode,
          bankName: body.bankName,
          accountNumberEnc: encryptString(body.accountNumber),
          accountLast4: body.accountNumber.slice(-4),
          accountName: resolvedName,
          narration: body.narration ?? null,
        })
        .returning();

      let r = null;
      if (body.rule && ruleValue !== null) {
        const [insertedRule] = await tx
          .insert(splitRules)
          .values({
            userId: user.id,
            name: body.rule.name,
            destinationType: 'BENEFICIARY',
            destinationId: row!.id,
            method: body.rule.method,
            value: ruleValue,
            priority: body.rule.priority,
            status: body.rule.activate ? 'ACTIVE' : 'DRAFT',
          })
          .returning();
        r = insertedRule ?? null;
      }

      return { created: row!, createdRule: r };
    });

    await writeAuditLog({
      actorUserId: user.id,
      action: 'BENEFICIARY_CREATED',
      targetType: 'beneficiary',
      targetId: created.id,
    });
    if (createdRule) {
      await writeAuditLog({
        actorUserId: user.id,
        action: createdRule.status === 'ACTIVE' ? 'SPLIT_RULE_ACTIVATED' : 'SPLIT_RULE_DRAFTED',
        targetType: 'split_rule',
        targetId: createdRule.id,
      });
    }

    return jsonOk(
      {
        id: created.id,
        name: created.name,
        category: created.category,
        bankCode: created.bankCode,
        bankName: created.bankName,
        maskedAccountNumber: `******${created.accountLast4}`,
        accountName: created.accountName,
        narration: created.narration,
        linkedRule: createdRule
          ? {
              id: createdRule.id,
              name: createdRule.name,
              method: createdRule.method,
              value: createdRule.value.toString(),
              priority: createdRule.priority,
              status: createdRule.status,
            }
          : null,
      },
      201,
    );
  } catch (err) {
    return jsonError(err);
  }
}
