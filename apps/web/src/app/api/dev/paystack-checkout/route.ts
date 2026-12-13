import crypto from 'node:crypto';
import { desc, eq } from 'drizzle-orm';
import { assertCsrf, requireVerifiedUser, writeAuditLog } from '@/server/auth';
import { webhookEvents, withAdminTx } from '@/server/db';
import { AppError, jsonError, jsonOk } from '@/server/http';
import { paystackProvider } from '@/server/providers/paystack';
import { getPublicEnv } from '@/lib/public-env';

export const runtime = 'nodejs';

function assertDevUtilityEnabled() {
  if (process.env.NODE_ENV === 'production') {
    throw new AppError(404, 'not_found', 'Not found.');
  }
  const sk = process.env.PAYSTACK_SECRET_KEY ?? '';
  const pk = process.env.PAYSTACK_PUBLIC_KEY ?? '';
  if (!sk.startsWith('sk_test_') || !pk.startsWith('pk_test_')) {
    throw new AppError(
      400,
      'paystack_test_keys_required',
      'Paystack test keys (sk_test_ / pk_test_) are required for this utility.',
    );
  }
}

export async function POST(req: Request) {
  try {
    assertDevUtilityEnabled();
    await assertCsrf(req);
    const user = await requireVerifiedUser();

    const reference = `ps_devchk_${crypto.randomUUID().slice(0, 12)}`;
    const appOrigin = getPublicEnv().NEXT_PUBLIC_APP_URL.replace(/\/$/, '');
    const callbackUrl = `${appOrigin}/dev/paystack-test?reference=${encodeURIComponent(reference)}`;

    const init = await paystackProvider.initializeTransaction({
      email: user.email,
      amountMinor: 100_000n, // NGN 1,000.00 in kobo
      reference,
      callbackUrl,
      metadata: {
        kind: 'dev_checkout_test',
        userId: user.id,
      },
    });

    await writeAuditLog({
      actorUserId: user.id,
      action: 'DEV_PAYSTACK_CHECKOUT_INITIALIZED',
      targetType: 'paystack_transaction',
      targetId: init.reference,
      metadata: { amountMinor: '100000', currency: 'NGN' },
    });

    return jsonOk({
      reference: init.reference,
      authorizationUrl: init.authorizationUrl,
      accessCode: init.accessCode,
      publicKey: paystackProvider.getPublicKey(),
      amountNaira: '1,000.00',
    });
  } catch (err) {
    return jsonError(err);
  }
}

export async function GET(req: Request) {
  try {
    assertDevUtilityEnabled();
    await requireVerifiedUser();
    const { searchParams } = new URL(req.url);
    const reference = searchParams.get('reference')?.trim() ?? '';
    if (!reference) {
      throw new AppError(400, 'validation_failed', 'reference query parameter is required.');
    }

    const verified = await paystackProvider.verifyTransaction(reference);
    const webhookRows = await withAdminTx((tx) =>
      tx
        .select({
          eventId: webhookEvents.eventId,
          eventType: webhookEvents.eventType,
          processedAt: webhookEvents.processedAt,
        })
        .from(webhookEvents)
        .where(eq(webhookEvents.provider, 'paystack'))
        .orderBy(desc(webhookEvents.processedAt))
        .limit(10),
    );

    const matchingWebhook = webhookRows.find((w) => w.eventId.includes(reference)) ?? null;

    return jsonOk({
      transaction: {
        reference: verified.reference,
        status: verified.status,
        amountMinor: verified.amountMinor.toString(),
        currency: verified.currency,
        channel: verified.channel,
      },
      webhookReceived: Boolean(matchingWebhook),
      matchingWebhook,
      recentPaystackWebhooks: webhookRows,
    });
  } catch (err) {
    return jsonError(err);
  }
}
