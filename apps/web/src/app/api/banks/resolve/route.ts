import { requireVerifiedUser } from '@/server/auth';
import { AppError, jsonError, jsonOk } from '@/server/http';
import { hepaidProvider } from '@/server/providers/hepaid';

export const runtime = 'nodejs';

export async function GET(req: Request) {
  try {
    await requireVerifiedUser();
    const { searchParams } = new URL(req.url);
    const bankCode = searchParams.get('bankCode')?.trim() ?? '';
    const accountNumber = searchParams.get('accountNumber')?.trim() ?? '';

    if (!bankCode || !/^\d{10}$/.test(accountNumber)) {
      throw new AppError(400, 'validation_failed', 'Valid bankCode and 10-digit accountNumber are required.');
    }

    const resolved = await hepaidProvider.resolveBankAccount(bankCode, accountNumber);
    return jsonOk(resolved);
  } catch (err) {
    return jsonError(err);
  }
}
