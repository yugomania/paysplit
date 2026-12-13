import 'server-only';
import type { KycCheckResult, VerificationProvider } from '@paysplit/core';
import { DemoKycVerificationProvider } from './demo-kyc';

export class DojahVerificationProvider implements VerificationProvider {
  readonly region = 'NG';
  private readonly baseUrl: string;
  private readonly appId: string;
  private readonly secretKey: string;

  constructor() {
    this.baseUrl = (process.env.DOJAH_BASE_URL ?? 'https://sandbox.dojah.io').replace(/\/$/, '');
    this.appId = process.env.DOJAH_APP_ID ?? '';
    this.secretKey = process.env.DOJAH_SECRET_KEY ?? '';
  }

  private isConfigured(): boolean {
    return Boolean(this.appId && this.secretKey);
  }

  private headers(): Record<string, string> {
    return {
      AppId: this.appId,
      Authorization: this.secretKey,
      'Content-Type': 'application/json',
    };
  }

  async verifyIdentity(input: {
    idType: 'BVN' | 'NIN';
    idNumber: string;
    firstName: string;
    lastName: string;
  }): Promise<KycCheckResult> {
    if (!this.isConfigured()) {
      return {
        status: 'ACTION_REQUIRED',
        reason: 'Dojah sandbox credentials (DOJAH_APP_ID / DOJAH_SECRET_KEY) are not configured on the server.',
      };
    }

    const endpoint =
      input.idType === 'BVN'
        ? `/api/v1/kyc/bvn?bvn=${encodeURIComponent(input.idNumber)}`
        : `/api/v1/kyc/nin?nin=${encodeURIComponent(input.idNumber)}`;

    const res = await fetch(`${this.baseUrl}${endpoint}`, {
      method: 'GET',
      headers: this.headers(),
      signal: AbortSignal.timeout(20_000),
    });

    const data = (await res.json().catch(() => ({}))) as {
      entity?: { first_name?: string; last_name?: string };
      error?: string;
    };

    if (!res.ok || !data.entity) {
      return {
        status: 'REJECTED',
        reason: data.error ?? `Identity verification failed (HTTP ${res.status})`,
      };
    }

    const fn = typeof data.entity.first_name === 'string' ? data.entity.first_name : '';
    const ln = typeof data.entity.last_name === 'string' ? data.entity.last_name : '';
    const fullName = [fn, ln].filter(Boolean).join(' ');
    return {
      status: 'IN_PROGRESS',
      providerRef: `dojah_${input.idType.toLowerCase()}_${Date.now()}`,
      fullName: fullName || `${input.firstName} ${input.lastName}`,
    };
  }

  /**
   * Calls Dojah's dedicated liveness endpoint (/api/v1/ml/liveness) rather than
   * relying on selfie match alone.
   */
  async verifyLiveness(input: {
    idType: 'BVN' | 'NIN';
    idNumber: string;
    selfieBase64: string;
  }): Promise<KycCheckResult> {
    if (!this.isConfigured()) {
      return {
        status: 'ACTION_REQUIRED',
        reason: 'Dojah sandbox credentials (DOJAH_APP_ID / DOJAH_SECRET_KEY) are not configured on the server.',
      };
    }

    const cleanImage = input.selfieBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '').trim();

    const res = await fetch(`${this.baseUrl}/api/v1/ml/liveness`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({ image: cleanImage }),
      signal: AbortSignal.timeout(25_000),
    });

    const data = (await res.json().catch(() => ({}))) as {
      entity?: {
        liveness?: { liveness_check?: boolean; liveness_probability?: number };
        liveness_check?: boolean;
      };
      error?: string;
    };

    if (!res.ok || !data.entity) {
      return {
        status: 'REJECTED',
        reason: data.error ?? `Liveness verification failed (HTTP ${res.status})`,
      };
    }

    const passed = data.entity.liveness?.liveness_check ?? data.entity.liveness_check ?? false;
    if (!passed) {
      return {
        status: 'REJECTED',
        reason: 'Liveness check failed. Please retake in good lighting.',
      };
    }

    return {
      status: 'APPROVED',
      providerRef: `dojah_liveness_${Date.now()}`,
    };
  }
}

export function getVerificationProvider(country: string): VerificationProvider & { isSimulated?: boolean } {
  if (country.toUpperCase() !== 'NG' && country.toUpperCase() !== 'NIGERIA') {
    throw new Error(`Region "${country}" is not supported in PaySplit v1.`);
  }
  if (process.env.KYC_PROVIDER_MODE === 'demo') {
    return new DemoKycVerificationProvider();
  }
  return new DojahVerificationProvider();
}
