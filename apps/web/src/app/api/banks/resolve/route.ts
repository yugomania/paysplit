import { requireVerifiedUser } from '@/server/auth';
import { AppError, jsonError, jsonOk } from '@/server/http';
import { resolveSyntheticBeneficiaryFixture } from '@/server/providers/dev-beneficiary-simulator';
import { getPaymentProvider, isClientProviderError } from '@/server/providers/payment';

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

    try {
      const resolved = await getPaymentProvider().resolveBankAccount(bankCode, accountNumber);
      return jsonOk(resolved);
    } catch (err) {
      const fixture = resolveSyntheticBeneficiaryFixture(bankCode, accountNumber);
      if (fixture) {
        return jsonOk({ accountName: fixture.accountName, simulated: true });
      }
      const { isClientError, message } = isClientProviderError(err);
      if (isClientError) {
        throw new AppError(422, 'invalid_bank_account', message);
      }
      throw err;
    }
  } catch (err) {
    return jsonError(err);
  }
}
