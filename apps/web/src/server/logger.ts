import 'server-only';

const REDACTED = '[REDACTED]';
const SENSITIVE_KEYS = new Set([
  'password',
  'confirmpassword',
  'passwordhash',
  'token',
  'accesstoken',
  'sessiontoken',
  'secret',
  'authorization',
  'cookie',
  'set-cookie',
  'bvn',
  'nin',
  'idnumber',
  'accountnumber',
  'accountnumberenc',
  'selfie',
  'selfiebase64',
  'database_url',
  'hepaid_secret_key',
  'hepaid_webhook_secret',
  'paystack_secret_key',
  'paystack_webhook_secret',
  'dojah_secret_key',
  'smtp_password',
  'session_secret',
  'kyc_encryption_key',
  'tick_secret',
]);

function redactValue(key: string, value: unknown, depth = 0): unknown {
  if (depth > 6) return '[MAX_DEPTH]';
  if (SENSITIVE_KEYS.has(key.toLowerCase())) return REDACTED;
  if (typeof value === 'string') {
    if (value.startsWith('hp_test_') || value.startsWith('hp_live_') || value.startsWith('whsec_') || value.startsWith('postgres://') || value.startsWith('postgresql://')) {
      return REDACTED;
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactValue(key, item, depth + 1));
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = redactValue(k, v, depth + 1);
    }
    return out;
  }
  return value;
}

function emit(level: 'info' | 'warn' | 'error', event: string, context?: Record<string, unknown>) {
  const entry = {
    ts: new Date().toISOString(),
    level,
    event,
    ...(context ? (redactValue('', context) as Record<string, unknown>) : {}),
  };
  const line = JSON.stringify(entry);
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.info(line);
}

export const logger = {
  info: (event: string, context?: Record<string, unknown>) => emit('info', event, context),
  warn: (event: string, context?: Record<string, unknown>) => emit('warn', event, context),
  error: (event: string, context?: Record<string, unknown>) => emit('error', event, context),
};
