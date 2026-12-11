import 'server-only';
import type { KycCheckResult, VerificationProvider } from '@paysplit/core';

/**
 * Clearly labelled demonstration VerificationProvider using synthetic test identities only.
 * Hard-blocked if live payment keys (hp_live_*) are configured so simulated KYC can never
 * authorize real-money transactions.
 */
export class DemoKycVerificationProvider implements VerificationProvider {
  readonly region = 'NG';
  readonly isSimulated = true;

  private assertSafeMode() {
    if (process.env.HEPAID_SECRET_KEY?.startsWith('hp_live_')) {
      throw new Error('Demo KYC provider cannot be used with live payment credentials.');
    }
  }

  async verifyIdentity(input: {
    idType: 'BVN' | 'NIN';
    idNumber: string;
    firstName: string;
    lastName: string;
  }): Promise<KycCheckResult> {
    this.assertSafeMode();

    if (
      (input.idType === 'BVN' && input.idNumber === '22222222222') ||
      (input.idType === 'NIN' && input.idNumber === '70123456789')
    ) {
      return {
        status: 'IN_PROGRESS',
        providerRef: `demo_${input.idType.toLowerCase()}_ok`,
        fullName: `${input.firstName} ${input.lastName}`,
      };
    }

    if (input.idNumber === '11111111111') {
      return {
        status: 'PENDING_REVIEW',
        providerRef: 'demo_pending_review',
        reason: 'Simulated KYC verification is pending manual review.',
      };
    }

    if (input.idNumber === '99999999999') {
      return {
        status: 'ACTION_REQUIRED',
        providerRef: 'demo_expired_challenge',
        reason: 'Simulated verification session expired or requires re-submission.',
      };
    }

    return {
      status: 'REJECTED',
      providerRef: 'demo_rejected',
      reason:
        input.idNumber === '00000000000'
          ? 'Simulated identity check rejected.'
          : 'Demo mode only accepts synthetic test identities (BVN 22222222222, NIN 70123456789, 11111111111, 99999999999, 00000000000).',
    };
  }

  async verifyLiveness(input: {
    idType: 'BVN' | 'NIN';
    idNumber: string;
    selfieBase64: string;
  }): Promise<KycCheckResult> {
    this.assertSafeMode();

    if (input.selfieBase64.startsWith('demo:pass:')) {
      return {
        status: 'APPROVED',
        providerRef: 'demo_liveness_approved',
      };
    }

    if (input.selfieBase64.startsWith('demo:pending:')) {
      return {
        status: 'PENDING_REVIEW',
        providerRef: 'demo_liveness_pending',
        reason: 'Simulated liveness check is pending review.',
      };
    }

    if (input.selfieBase64.startsWith('demo:expired:')) {
      return {
        status: 'ACTION_REQUIRED',
        providerRef: 'demo_liveness_expired',
        reason: 'Simulated liveness session expired. Please retry.',
      };
    }

    return {
      status: 'REJECTED',
      providerRef: 'demo_liveness_failed',
      reason: 'Simulated liveness check failed.',
    };
  }
}
