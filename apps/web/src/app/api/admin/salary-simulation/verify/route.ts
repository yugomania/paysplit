import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { assertCsrf, checkRateLimit, requireAdmin, writeAuditLog } from '@/server/auth';
import { paystackSalarySimulations, withAdminTx } from '@/server/db';
import { AppError, jsonError, jsonOk, parseJsonBody } from '@/server/http';
import { settleTestSalary } from '@/server/paystack-salary';
import { paystackProvider } from '@/server/providers/paystack';
import { assertPaystackSimulationEnabled } from '@/server/sandbox-config';

export async function POST(req: Request) {
  try {
    await assertCsrf(req);
    const admin = await requireAdmin();
    assertPaystackSimulationEnabled();
    const { id } = await parseJsonBody(req, z.object({ id: z.string().uuid() }).strict());
    await checkRateLimit(`salary_verify:${admin.id}`, 12, 300);
    const read = async () => {
      const [row] = await withAdminTx(tx => tx.select().from(paystackSalarySimulations)
        .where(eq(paystackSalarySimulations.id, id)).limit(1));
      if (!row) throw new AppError(404, 'not_found', 'Salary checkout not found.');
      return row;
    };
    const sim = await read();
    if (sim.status !== 'PENDING') return jsonOk({ status: sim.status });
    await writeAuditLog({
      actorUserId: admin.id, action: 'SANDBOX_SALARY_VERIFY_REQUESTED',
      targetType: 'paystack_salary_simulation', targetId: id,
    });
    const verified = await paystackProvider.verifyTransaction(sim.reference).catch(() => {
      throw new AppError(502, 'verification_unavailable', 'Paystack verification unavailable. Retry this reference later.');
    });
    if (verified.domain !== 'test' || verified.reference !== sim.reference ||
        verified.amountMinor !== sim.amountMinor || verified.currency !== sim.currency || sim.currency !== 'NGN') {
      throw new AppError(409, 'payment_mismatch', 'Payment details do not match this test checkout. Review the Paystack reference.');
    }
    if (verified.status !== 'success') {
      throw new AppError(409, 'payment_unconfirmed', 'Paystack has not confirmed a successful charge. Check the existing reference in Test Mode.');
    }
    const meta = verified.metadata;
    if (meta?.kind !== 'sandbox_salary_simulation' || meta.targetUserId !== sim.targetUserId ||
        meta.simulationId !== sim.id || meta.purpose !== sim.purpose) {
      throw new AppError(409, 'customer_mismatch', 'Paystack did not confirm this salary instruction and customer.');
    }
    const result = await settleTestSalary(verified, admin.id);
    return jsonOk({ status: result ? 'COMPLETED' : (await read()).status });
  } catch (err) {
    return jsonError(err);
  }
}
