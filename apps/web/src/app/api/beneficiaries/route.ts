import { z } from 'zod';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { beneficiaries, withTenantTx } from '@/server/db';
import { encryptString } from '@/server/crypto';
import { assertCsrf, requireVerifiedUser, writeAuditLog } from '@/server/auth';
import { AppError, jsonError, jsonOk, parseJsonBody } from '@/server/http';
import { hepaidProvider } from '@/server/providers/hepaid';

export const runtime = 'nodejs';

const CreateBeneficiarySchema = z.object({
  name: z.string().trim().min(1, 'Beneficiary name is required').max(80),
  category: z.enum(['Family', 'Personal', 'Rent', 'Utilities', 'Education', 'Bills', 'Other']),
  bankCode: z.string().trim().min(1, 'Bank is required'),
  bankName: z.string().trim().min(1, 'Bank name is required'),
  accountNumber: z.string().trim().regex(/^\d{10}$/, 'Account number must be 10 digits'),
  narration: z.string().trim().max(120).optional(),
});

export async function GET() {
  try {
    const user = await requireVerifiedUser();
    const rows = await withTenantTx(user.id, (tx) =>
      tx
        .select()
        .from(beneficiaries)
        .where(and(eq(beneficiaries.userId, user.id), isNull(beneficiaries.deletedAt)))
        .orderBy(desc(beneficiaries.createdAt)),
    );
    return jsonOk(
      rows.map((b) => ({
        id: b.id,
        name: b.name,
        category: b.category,
        bankCode: b.bankCode,
        bankName: b.bankName,
        maskedAccountNumber: `******${b.accountLast4}`,
        accountName: b.accountName,
        narration: b.narration,
        createdAt: b.createdAt,
      })),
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

    let resolvedName: string;
    try {
      const res = await hepaidProvider.resolveBankAccount(body.bankCode, body.accountNumber);
      resolvedName = res.accountName;
    } catch {
      throw new AppError(400, 'invalid_bank_account', 'Could not verify bank account details with provider.');
    }

    const created = await withTenantTx(user.id, async (tx) => {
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
      return row!;
    });

    await writeAuditLog({
      actorUserId: user.id,
      action: 'BENEFICIARY_CREATED',
      targetType: 'beneficiary',
      targetId: created.id,
    });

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
      },
      201,
    );
  } catch (err) {
    return jsonError(err);
  }
}
