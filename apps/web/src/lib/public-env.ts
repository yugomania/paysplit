import { z } from 'zod';

const PublicEnvSchema = z.object({
  NEXT_PUBLIC_APP_URL: z.string().url().default('http://localhost:3000'),
});

export function getPublicEnv() {
  const explicit = process.env.NEXT_PUBLIC_APP_URL?.trim();
  const vercelProdHost = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  const resolved =
    explicit ||
    (vercelProdHost
      ? `https://${vercelProdHost.replace(/^https?:\/\//, '').replace(/\/+$/, '')}`
      : 'http://localhost:3000');

  return PublicEnvSchema.parse({
    NEXT_PUBLIC_APP_URL: resolved,
  });
}
