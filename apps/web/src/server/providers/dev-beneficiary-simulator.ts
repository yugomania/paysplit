import crypto from 'node:crypto';
import type { TransferResult } from '@paysplit/core';
import { isSandboxSimulationEnabled } from '../sandbox-config';

export interface SyntheticBeneficiaryFixture {
  bankCode: string;
  bankName: string;
  accountNumber: string;
  accountName: string;
  simulatedOutcome: 'SUCCEEDED' | 'PENDING' | 'FAILED';
  failureReason?: string;
}

/**
 * Strictly development-only synthetic Beneficiary fixtures for Prompt 08F functional testing.
 * Disabled in production (`NODE_ENV === 'production'`).
 */
export const SYNTHETIC_BENEFICIARY_FIXTURES: SyntheticBeneficiaryFixture[] = [
  {
    bankCode: '057',
    bankName: 'Zenith Bank',
    accountNumber: '1000000001',
    accountName: 'QA TEST (Sandbox Fixture)',
    simulatedOutcome: 'SUCCEEDED',
  },
  {
    bankCode: '058',
    bankName: 'Guaranty Trust Bank',
    accountNumber: '1000000002',
    accountName: 'TEST BENEFICIARY A (Sandbox)',
    simulatedOutcome: 'SUCCEEDED',
  },
  {
    bankCode: '044',
    bankName: 'Access Bank',
    accountNumber: '1000000003',
    accountName: 'TEST BENEFICIARY B (Sandbox)',
    simulatedOutcome: 'SUCCEEDED',
  },
  {
    bankCode: '011',
    bankName: 'First Bank of Nigeria',
    accountNumber: '1000000004',
    accountName: 'TEST PENDING RECIPIENT (Sandbox)',
    simulatedOutcome: 'PENDING',
  },
  {
    bankCode: '033',
    bankName: 'United Bank For Africa',
    accountNumber: '1000000005',
    accountName: 'TEST FAIL RECIPIENT (Sandbox)',
    simulatedOutcome: 'FAILED',
    failureReason: 'Simulated bank rejection: invalid/closed recipient account',
  },
  {
    bankCode: '232',
    bankName: 'Sterling Bank',
    accountNumber: '1000000006',
    accountName: 'TEST REVERSAL RECIPIENT (Sandbox)',
    simulatedOutcome: 'SUCCEEDED',
  },
];

export function isDevBeneficiarySimulatorEnabled(): boolean {
  return isSandboxSimulationEnabled();
}

export function resolveSyntheticBeneficiaryFixture(
  bankCode: string,
  accountNumber: string,
): SyntheticBeneficiaryFixture | null {
  if (!isDevBeneficiarySimulatorEnabled()) return null;
  const normalizedCode = bankCode.trim();
  const normalizedAcct = accountNumber.trim();
  return (
    SYNTHETIC_BENEFICIARY_FIXTURES.find(
      (f) => f.accountNumber === normalizedAcct && (f.bankCode === normalizedCode || normalizedCode.endsWith(f.bankCode)),
    ) ?? null
  );
}

export function simulateSandboxTransfer(input: {
  reference: string;
  amountMinor: bigint;
  fixture: SyntheticBeneficiaryFixture;
}): TransferResult {
  const providerTransferId = `sim_trf_${crypto.randomUUID().slice(0, 12)}`;
  return {
    providerTransferId,
    reference: input.reference,
    status: input.fixture.simulatedOutcome,
    amountMinor: input.amountMinor,
    feeMinor: 0n,
    failureReason: input.fixture.failureReason ?? null,
  };
}
