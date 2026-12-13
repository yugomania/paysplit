import { requireVerifiedUser } from '@/server/auth';
import { AppError, jsonError } from '@/server/http';
import { getUserTransactionById } from '@/server/reporting-service';
import { generateTransactionReceiptPdf } from '@/server/pdf-service';

export const runtime = 'nodejs';

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireVerifiedUser();
    const { id } = await ctx.params;
    const tx = await getUserTransactionById(user.id, id);
    if (!tx) throw new AppError(404, 'not_found', 'Transaction not found.');

    if (tx.status !== 'SUCCEEDED') {
      throw new AppError(
        409,
        'receipt_unavailable_for_status',
        `Receipts are only available for succeeded transactions (current status: ${tx.status}).`,
      );
    }

    const pdfBuf = await generateTransactionReceiptPdf(tx, {
      name: `${user.firstName} ${user.lastName}`,
      email: user.email,
    });

    const safeRef = tx.reference.replace(/[^a-zA-Z0-9_-]/g, '');
    return new Response(new Uint8Array(pdfBuf), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="paysplit-receipt-${safeRef}.pdf"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    return jsonError(err);
  }
}
