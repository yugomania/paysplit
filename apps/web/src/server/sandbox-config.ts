import 'server-only';
import { AppError } from './http';

export type AppEnvironment = 'local' | 'assessment' | 'production';

export function getAppEnv(): AppEnvironment {
  const raw = process.env.APP_ENV?.trim().toLowerCase();
  if (!raw) {
    return process.env.NODE_ENV === 'production' ? 'production' : 'local';
  }
  if (raw === 'local' || raw === 'assessment' || raw === 'production') {
    return raw;
  }
  throw new AppError(500, 'invalid_app_env', `Unsupported APP_ENV value: ${raw}`);
}

export function hasLivePaymentCredentials(): boolean {
  const hp = process.env.HEPAID_SECRET_KEY ?? '';
  const psSk = process.env.PAYSTACK_SECRET_KEY ?? '';
  const psPk = process.env.PAYSTACK_PUBLIC_KEY ?? '';
  return hp.startsWith('hp_live_') || psSk.startsWith('sk_live_') || psPk.startsWith('pk_live_');
}

export function assertValidSandboxConfig(): void {
  const appEnv = getAppEnv();
  const rawSim = process.env.SANDBOX_SIMULATION_ENABLED?.trim().toLowerCase();
  const simFlagTrue = rawSim === 'true';
  const simFlagFalse = rawSim === 'false';

  if (rawSim !== undefined && rawSim !== '' && !simFlagTrue && !simFlagFalse) {
    throw new AppError(500, 'invalid_sandbox_config', 'SANDBOX_SIMULATION_ENABLED must be "true" or "false".');
  }

  if (appEnv === 'production' && simFlagTrue) {
    throw new AppError(
      500,
      'invalid_sandbox_config',
      'SANDBOX_SIMULATION_ENABLED cannot be enabled when APP_ENV=production.',
    );
  }

  if ((appEnv === 'assessment' || simFlagTrue) && hasLivePaymentCredentials()) {
    throw new AppError(
      500,
      'prohibited_live_credentials',
      'Live payment credentials are prohibited when APP_ENV=assessment or SANDBOX_SIMULATION_ENABLED=true.',
    );
  }

  if (appEnv === 'assessment' && simFlagTrue) {
    const hp = process.env.HEPAID_SECRET_KEY ?? '';
    const psSk = process.env.PAYSTACK_SECRET_KEY ?? '';
    const psPk = process.env.PAYSTACK_PUBLIC_KEY ?? '';
    if (hp && !hp.startsWith('hp_test_')) {
      throw new AppError(500, 'invalid_sandbox_config', 'HEPAID_SECRET_KEY must be a test key (hp_test_) in assessment mode.');
    }
    if (psSk && !psSk.startsWith('sk_test_')) {
      throw new AppError(500, 'invalid_sandbox_config', 'PAYSTACK_SECRET_KEY must be a test key (sk_test_) in assessment mode.');
    }
    if (psPk && !psPk.startsWith('pk_test_')) {
      throw new AppError(500, 'invalid_sandbox_config', 'PAYSTACK_PUBLIC_KEY must be a test key (pk_test_) in assessment mode.');
    }
  }
}

export function isSandboxSimulationEnabled(): boolean {
  assertValidSandboxConfig();
  if (hasLivePaymentCredentials()) return false;

  const appEnv = getAppEnv();
  const rawSim = process.env.SANDBOX_SIMULATION_ENABLED?.trim().toLowerCase();

  if (appEnv === 'production') return false;
  if (appEnv === 'assessment') return rawSim === 'true';
  // local dev / test: enabled unless explicitly disabled
  return rawSim !== 'false';
}

export function assertPaystackSimulationEnabled(): void {
  if (!isSandboxSimulationEnabled()) {
    throw new AppError(404, 'not_found', 'Not found.');
  }
  const sk = process.env.PAYSTACK_SECRET_KEY ?? '';
  const pk = process.env.PAYSTACK_PUBLIC_KEY ?? '';
  if (!sk.startsWith('sk_test_') || !pk.startsWith('pk_test_')) {
    throw new AppError(
      400,
      'paystack_test_keys_required',
      'Paystack test keys (sk_test_ / pk_test_) are required for Sandbox Salary Simulation.',
    );
  }
}

export function getSandboxPublicStatus(): { enabled: boolean; appEnv: AppEnvironment } {
  try {
    return {
      enabled: isSandboxSimulationEnabled(),
      appEnv: getAppEnv(),
    };
  } catch {
    return { enabled: false, appEnv: 'production' };
  }
}
