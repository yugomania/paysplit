import 'server-only';
import { AppError } from '../http';
import { assertPaystackSimulationEnabled } from '../sandbox-config';
import { PaystackError, paystackProvider } from './paystack';

export const zenithPurpose = 'PAYSTACK_ZENITH_TEST';
export const isZenithTest = (code: string, account: string) => code === '057' && account === '1000000001';
export const isZenithTransfer = (ref: string) => /^pszen_[a-f0-9]{32}$/.test(ref);

type Expected = { reference: string; amountMinor: bigint; providerTransferId?: string | null };
type Verified = {
  reference: string; transfer_code: string; amount: number; domain: string; currency: string;
  status: string; recipient: { details: { bank_code: string; account_number: string } };
};

export function assertZenithSandbox() {
  assertPaystackSimulationEnabled();
  if ((process.env.PAYSTACK_BASE_URL || 'https://api.paystack.co').replace(/\/$/, '') !== 'https://api.paystack.co') {
    throw new AppError(503, 'invalid_paystack_origin', 'Paystack test payouts require the Paystack API origin.');
  }
}

// Only a verified transfer can settle a hold. Never infer success from checkout, OTP or HTTP 200.
export async function verifyZenithTransfer(expected: Expected) {
  assertZenithSandbox();
  if (!isZenithTransfer(expected.reference)) throw new Error('Unexpected payout reference');
  const dto = await paystackProvider.testTransferRequest<Verified>('GET', '/transfer/verify/' + expected.reference);
  const details = dto.recipient?.details;
  if (dto.domain !== 'test' || dto.currency !== 'NGN' || dto.reference !== expected.reference ||
      !Number.isSafeInteger(dto.amount) || BigInt(dto.amount) !== expected.amountMinor ||
      !dto.transfer_code?.startsWith('TRF_') ||
      (expected.providerTransferId && expected.providerTransferId !== dto.transfer_code) ||
      !details || !isZenithTest(details.bank_code, details.account_number)) {
    throw new Error('Paystack payout verification mismatch');
  }
  const status = dto.status === 'success' ? 'SUCCEEDED' : dto.status === 'reversed' ? 'REVERSED'
    : ['failed', 'abandoned', 'rejected', 'blocked'].includes(dto.status) ? 'FAILED' : 'PENDING';
  return {
    reference: expected.reference, providerTransferId: dto.transfer_code, incomingStatus: status,
    otpRequired: dto.status === 'otp',
    failureReason: status === 'FAILED' ? 'Paystack test transfer failed' : null,
  } as const;
}

export async function dispatchZenithTransfer(expected: Expected) {
  assertZenithSandbox();
  const { reference, amountMinor } = expected;
  if (!isZenithTransfer(reference) || amountMinor <= 0n || amountMinor > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error('Invalid sandbox payout');
  }
  let code: string;
  try {
    const resolved = await paystackProvider.testTransferRequest<{account_name: string; account_number: string}>(
      'GET', '/bank/resolve?account_number=1000000001&bank_code=057',
    );
    if (resolved.account_number !== '1000000001') throw new Error('Unexpected test account');
    if (!resolved.account_name?.trim()) throw new Error('No test account name');
    const recipient = await paystackProvider.testTransferRequest<{recipient_code: string}>('POST', '/transferrecipient', {
      type: 'nuban', name: resolved.account_name, account_number: '1000000001', bank_code: '057', currency: 'NGN',
    });
    if (!recipient.recipient_code?.startsWith('RCP_')) throw new Error('No test recipient');
    code = recipient.recipient_code;
  } catch {
    return { reference, incomingStatus: 'FAILED' as const, failureReason: 'Could not verify Paystack test recipient' };
  }
  try {
    await paystackProvider.testTransferRequest('POST', '/transfer', {
      source: 'balance', amount: Number(amountMinor), currency: 'NGN', reference, recipient: code,
      reason: 'PaySplit assessment test transfer',
    });
  } catch (err) {
    // A duplicate reference or ambiguous error must be verified, never refunded on HTTP status alone.
    if (err instanceof PaystackError && /insufficient (funds|balance)/i.test(err.message) &&
        [400, 422].includes(err.status)) {
      return { reference, incomingStatus: 'FAILED' as const, failureReason: 'Insufficient Paystack test balance' };
    }
  }
  return verifyZenithTransfer(expected);
}
