import { z } from 'zod';
import { assertCsrf, checkRateLimit, requireAdmin, writeAuditLog } from '@/server/auth';
import { AppError, jsonError, jsonOk, parseJsonBody } from '@/server/http';
import { assertZenithSandbox, isZenithTransfer } from '@/server/providers/zenith-test';
import { paystackProvider } from '@/server/providers/paystack';
import { refreshZenithTransfer } from '@/server/split-service';

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await assertCsrf(req);
    const admin = await requireAdmin();
    assertZenithSandbox();
    const { id } = await params;
    if (!isZenithTransfer(id)) throw new AppError(404, 'not_found', 'Test transfer not found.');
    const { otp } = await parseJsonBody(req, z.object({ otp: z.string().regex(/^\d{6}$/).optional() }));
    await checkRateLimit(`test_transfer:${admin.id}`, 20, 300);
    const refresh = async () => {
      const result = await refreshZenithTransfer(id).catch(() => {
        throw new AppError(502, 'verify_failed', 'Unable to verify Paystack status. Check again later.');
      });
      if (!result) throw new AppError(404, 'not_found', 'Test transfer not found.');
      return result;
    };
    let result = await refresh();
    if (otp && result.otpRequired) {
      await checkRateLimit(`test_transfer_otp:${id}`, 5, 300);
      await writeAuditLog({
        actorUserId: admin.id, action: 'PAYSTACK_TEST_FINALIZE_ATTEMPT', targetType: 'transfer', targetId: id,
        metadata: { provider: 'paystack' },
      });
      try {
        await paystackProvider.testTransferRequest('POST', '/transfer/finalize_transfer', {
          transfer_code: result.providerTransferId, otp,
        });
      } catch {
        throw new AppError(502, 'otp_unconfirmed', 'OTP approval was not confirmed. Refresh the transfer status.');
      }
      result = await refresh();
    }
    return jsonOk({ otpRequired: result.otpRequired, status: result.incomingStatus });
  } catch (err) {
    return jsonError(err);
  }
}
