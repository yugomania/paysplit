import crypto from 'node:crypto';
import { runScheduledTick } from '@/server/reconciliation-service';
import { jsonError, jsonOk } from '@/server/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function matchesSecret(token: string, expected: string | undefined): boolean {
  if (!expected) return false;
  const a = Buffer.from(token);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function isAuthorized(req: Request): boolean {
  const auth = req.headers.get('authorization') ?? '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!token) return false;

  return matchesSecret(token, process.env.TICK_SECRET) || matchesSecret(token, process.env.CRON_SECRET);
}

async function handle(req: Request) {
  try {
    if (!isAuthorized(req)) {
      return Response.json(
        { success: false, data: null, error: { code: 'unauthorized', message: 'Invalid tick token.' } },
        { status: 401 },
      );
    }
    const result = await runScheduledTick();
    return jsonOk(result);
  } catch (err) {
    return jsonError(err);
  }
}

export async function GET(req: Request) {
  return handle(req);
}

export async function POST(req: Request) {
  return handle(req);
}
