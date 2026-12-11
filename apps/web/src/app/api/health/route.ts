import { sql } from 'drizzle-orm';
import { db } from '@/server/db';
import { logger } from '@/server/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    await db.execute(sql`SELECT 1`);
    return Response.json(
      { status: 'ok', db: 'up', timestamp: new Date().toISOString() },
      { status: 200 },
    );
  } catch (err) {
    logger.error('health_check_failed', {
      message: err instanceof Error ? err.message : 'Database check failed',
    });
    return Response.json(
      { status: 'degraded', db: 'down', timestamp: new Date().toISOString() },
      { status: 503 },
    );
  }
}
