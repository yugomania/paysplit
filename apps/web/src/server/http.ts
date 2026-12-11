import 'server-only';
import { z } from 'zod';
import { logger } from './logger';

export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
  }
}

export async function parseJsonBody<T extends z.ZodTypeAny>(req: Request, schema: T): Promise<z.infer<T>> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new AppError(400, 'invalid_json', 'Request body must be valid JSON.');
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new AppError(
      400,
      'validation_failed',
      parsed.error.issues[0]?.message ?? 'Validation failed',
      parsed.error.flatten().fieldErrors,
    );
  }
  return parsed.data;
}

export function jsonOk<T>(data: T, status = 200): Response {
  return Response.json({ success: true, data, error: null }, { status });
}

export function jsonError(err: unknown): Response {
  if (err instanceof AppError) {
    return Response.json(
      {
        success: false,
        data: null,
        error: { code: err.code, message: err.message, details: err.details ?? null },
      },
      { status: err.status },
    );
  }
  logger.error('unhandled_api_error', {
    message: err instanceof Error ? err.message : 'Unknown error',
  });
  return Response.json(
    {
      success: false,
      data: null,
      error: { code: 'internal_error', message: 'An unexpected error occurred.', details: null },
    },
    { status: 500 },
  );
}
