import { assertCsrf, destroySession, getSessionUser, writeAuditLog } from '@/server/auth';
import { jsonError, jsonOk } from '@/server/http';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  try {
    await assertCsrf(req);
    const u = await getSessionUser();
    await destroySession();
    if (u) {
      await writeAuditLog({ actorUserId: u.id, action: 'USER_LOGOUT', targetType: 'user', targetId: u.id });
    }
    return jsonOk({ loggedOut: true });
  } catch (err) {
    return jsonError(err);
  }
}
