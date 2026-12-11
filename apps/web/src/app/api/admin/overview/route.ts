import { sql } from 'drizzle-orm';
import { users, withAdminTx } from '@/server/db';
import { requireAdmin } from '@/server/auth';
import { jsonError, jsonOk } from '@/server/http';

export const runtime = 'nodejs';

export async function GET() {
  try {
    await requireAdmin();
    const counts = await withAdminTx(async (tx) => {
      const [row] = await tx
        .select({ totalUsers: sql<number>`count(*)::int` })
        .from(users);
      return row;
    });
    return jsonOk({ totalUsers: counts?.totalUsers ?? 0 });
  } catch (err) {
    return jsonError(err);
  }
}
