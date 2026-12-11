import { requireVerifiedUser } from '@/server/auth';
import { jsonError, jsonOk } from '@/server/http';
import { hepaidProvider } from '@/server/providers/hepaid';

export const runtime = 'nodejs';

export async function GET() {
  try {
    await requireVerifiedUser();
    const banks = await hepaidProvider.listBanks();
    return jsonOk(banks);
  } catch (err) {
    return jsonError(err);
  }
}
