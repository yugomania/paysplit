import type { PaymentProvider } from './ports';
import { HePaidError, hepaidProvider } from './hepaid';
import { PaystackError, paystackProvider } from './paystack';

export type PaymentProviderName = 'hepaid' | 'paystack';

export function getActivePaymentProviderName(): PaymentProviderName {
  return process.env.PAYMENT_PROVIDER === 'paystack' ? 'paystack' : 'hepaid';
}

export function getPaymentProvider(): PaymentProvider {
  return getActivePaymentProviderName() === 'paystack' ? paystackProvider : hepaidProvider;
}

export function isClientProviderError(err: unknown): { isClientError: boolean; message: string } {
  if (err instanceof HePaidError) {
    return { isClientError: err.status >= 400 && err.status < 500, message: err.message };
  }
  if (err instanceof PaystackError) {
    return { isClientError: err.status >= 400 && err.status < 500, message: err.message };
  }
  return { isClientError: false, message: err instanceof Error ? err.message : 'Unknown provider error' };
}
