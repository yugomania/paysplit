import { desc, eq } from 'drizzle-orm';
import { kycProfiles, salaryAccounts, users, withAdminTx } from '@/server/db';
import { requireAdmin } from '@/server/auth';
import { jsonError, jsonOk } from '@/server/http';

export const runtime = 'nodejs';

export async function GET(req: Request) {
  try {
    await requireAdmin();
    const url = new URL(req.url);
    const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
    const eligibleFilter = url.searchParams.get('eligible');
    const page = Math.max(1, Number(url.searchParams.get('page') ?? '1') || 1);
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') ?? '20') || 20));

    const rows = await withAdminTx((tx) =>
      tx
        .select({
          id: users.id,
          email: users.email,
          firstName: users.firstName,
          lastName: users.lastName,
          country: users.country,
          phone: users.phone,
          emailVerifiedAt: users.emailVerifiedAt,
          createdAt: users.createdAt,
          kycStatus: kycProfiles.status,
          kycProvider: kycProfiles.provider,
          idType: kycProfiles.idType,
          maskedId: kycProfiles.maskedId,
          salaryAccountStatus: salaryAccounts.status,
          providerWalletRef: salaryAccounts.providerWalletRef,
        })
        .from(users)
        .leftJoin(kycProfiles, eq(kycProfiles.userId, users.id))
        .leftJoin(salaryAccounts, eq(salaryAccounts.userId, users.id))
        .where(eq(users.role, 'USER'))
        .orderBy(desc(users.createdAt)),
    );

    const mapped = rows.map((r) => {
      const emailVerified = Boolean(r.emailVerifiedAt);
      const kycStatus = r.kycStatus ?? 'NOT_STARTED';
      const salaryStatus = r.salaryAccountStatus ?? 'NOT_PROVISIONED';
      let ineligibilityReason: string | null = null;
      if (!emailVerified) ineligibilityReason = 'Email not verified';
      else if (kycStatus !== 'APPROVED') ineligibilityReason = `KYC status is ${kycStatus}`;
      else if (salaryStatus !== 'ACTIVE') ineligibilityReason = `Salary account is ${salaryStatus}`;

      return {
        id: r.id,
        email: r.email,
        firstName: r.firstName,
        lastName: r.lastName,
        country: r.country,
        phone: r.phone ? `***${r.phone.slice(-4)}` : null,
        emailVerified,
        kycStatus,
        kycProvider: r.kycProvider ?? 'dojah',
        idType: r.idType,
        maskedId: r.maskedId,
        salaryAccountStatus: salaryStatus,
        payinEligible: ineligibilityReason === null,
        ineligibilityReason,
        createdAt: r.createdAt,
      };
    });

    const filtered = mapped.filter((u) => {
      if (eligibleFilter === 'true' && !u.payinEligible) return false;
      if (eligibleFilter === 'false' && u.payinEligible) return false;
      if (q) {
        const hay = `${u.email} ${u.firstName} ${u.lastName} ${u.id}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const total = filtered.length;
    const start = (page - 1) * limit;
    return jsonOk({
      items: filtered.slice(start, start + limit),
      total,
      page,
      limit,
    });
  } catch (err) {
    return jsonError(err);
  }
}
