import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { assertCsrf, requireAdmin, writeAuditLog } from '@/server/auth';
import { transfers, withAdminTx } from '@/server/db';
import { AppError, jsonError, jsonOk, parseJsonBody } from '@/server/http';
import { isDevBeneficiarySimulatorEnabled } from '@/server/providers/dev-beneficiary-simulator';
import { applyTransferOutcome } from '@/server/split-service';

export const runtime = 'nodejs';

const SimulateOutcomeSchema = z.object({
  outcome: z.enum(['SUCCEEDED', 'FAILED', 'REVERSED']),
  reason: z.string().trim().max(240).optional(),
});

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    if (!isDevBeneficiarySimulatorEnabled()) {
      throw new AppError(404, 'not_found', 'Not found.');
    }

    await assertCsrf(req);
    const admin = await requireAdmin();
    const { id } = await params;
    const body = await parseJsonBody(req, SimulateOutcomeSchema);

    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
    const [tr] = await withAdminTx((tx) =>
      tx
        .select()
        .from(transfers)
        .where(isUuid ? eq(transfers.id, id) : eq(transfers.reference, id))
        .limit(1),
    );
    if (!tr) {
      throw new AppError(404, 'not_found', 'Transfer not found.');
    }

    if (!tr.providerTransferId?.startsWith('sim_trf_') || tr.reference.startsWith('pszen_')) {
      throw new AppError(403, 'simulation_forbidden', 'Only simulated transfers can be changed here.');
    }
    const defaultReason =
      body.outcome === 'FAILED'
        ? 'Sandbox simulated transfer failure'
        : body.outcome === 'REVERSED'
          ? 'Sandbox simulated bank transfer reversal'
          : null;

    await applyTransferOutcome({
      reference: tr.reference,
      incomingStatus: body.outcome,
      providerTransferId: tr.providerTransferId ?? `sim_trf_${tr.reference}`,
      feeMinor: 0n,
      failureReason: body.reason ?? defaultReason,
    });

    await writeAuditLog({
      actorUserId: admin.id,
      action: 'SANDBOX_TRANSFER_OUTCOME_SIMULATED',
      targetType: 'transfer',
      targetId: tr.id,
      metadata: { reference: tr.reference, outcome: body.outcome, simulated: true },
    });

    return jsonOk({ id: tr.id, reference: tr.reference, simulatedOutcome: body.outcome });
  } catch (err) {
    return jsonError(err);
  }
}
