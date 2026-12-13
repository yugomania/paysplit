import { requireVerifiedUser } from '@/server/auth';
import { jsonError, jsonOk } from '@/server/http';
import { getPaymentProvider } from '@/server/providers/payment';

export const runtime = 'nodejs';

export async function GET() {
  try {
    await requireVerifiedUser();
    const banks = await getPaymentProvider().listBanks();
    return jsonOk(banks);
  } catch (err) {
    return jsonError(err);
  }
}
