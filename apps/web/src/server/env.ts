import 'server-only';
import { z } from 'zod';

const ServerEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  APP_ENV: z.enum(['local', 'assessment', 'production']).optional(),
  SANDBOX_SIMULATION_ENABLED: z.enum(['true', 'false']).optional(),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  DATABASE_MIGRATION_URL: z.string().optional().default(''),
  HEPAID_BASE_URL: z.string().url().default('https://hepaid-be-dev-14573850302.europe-west1.run.app/v1'),
  HEPAID_SECRET_KEY: z.string().optional().default(''),
  HEPAID_WEBHOOK_SECRET: z.string().optional().default(''),
  PAYMENT_PROVIDER: z.enum(['hepaid', 'paystack']).default('hepaid'),
  PAYSTACK_BASE_URL: z.string().url().default('https://api.paystack.co'),
  PAYSTACK_PUBLIC_KEY: z.string().optional().default(''),
  PAYSTACK_SECRET_KEY: z.string().optional().default(''),
  PAYSTACK_WEBHOOK_SECRET: z.string().optional().default(''),
  PAYSTACK_WEBHOOK_URL: z.string().optional().default(''),
  DOJAH_BASE_URL: z.string().url().default('https://sandbox.dojah.io'),
  DOJAH_APP_ID: z.string().optional().default(''),
  DOJAH_SECRET_KEY: z.string().optional().default(''),
  KYC_PROVIDER_MODE: z.enum(['dojah', 'demo']).default('dojah'),
  SMTP_HOST: z.string().default('smtp.zeptomail.com'),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_USER: z.string().optional().default(''),
  SMTP_PASSWORD: z.string().optional().default(''),
  EMAIL_FROM: z.string().default('PaySplit <noreply@talentnation.ai>'),
  SESSION_SECRET: z.string().min(32, 'SESSION_SECRET must be at least 32 characters'),
  KYC_ENCRYPTION_KEY: z.string().regex(/^[0-9a-fA-F]{64}$/, 'KYC_ENCRYPTION_KEY must be 64 hex chars'),
  TICK_SECRET: z.string().min(16, 'TICK_SECRET must be at least 16 characters'),
});

export type ServerEnv = z.infer<typeof ServerEnvSchema>;

let cachedEnv: ServerEnv | null = null;

export function getServerEnv(): ServerEnv {
  if (!cachedEnv) {
    cachedEnv = ServerEnvSchema.parse(process.env);
  }
  return cachedEnv;
}
