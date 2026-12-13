import { z } from 'zod';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { notifications, withTenantTx } from '@/server/db';
import { assertCsrf, requireUser } from '@/server/auth';
import { AppError, jsonError, jsonOk, parseJsonBody } from '@/server/http';

export const runtime = 'nodejs';

const MarkReadSchema = z
  .object({
    notificationId: z.string().uuid().optional(),
    markAllRead: z.boolean().optional(),
  })
  .refine((d) => Boolean(d.notificationId) || d.markAllRead === true, {
    message: 'Provide notificationId or markAllRead: true',
  });

export async function GET() {
  try {
    const user = await requireUser();
    const items = await withTenantTx(user.id, (tx) =>
      tx
        .select()
        .from(notifications)
        .where(eq(notifications.userId, user.id))
        .orderBy(desc(notifications.createdAt))
        .limit(50),
    );

    const unreadCount = items.filter((n) => n.readAt === null).length;

    return jsonOk({
      unreadCount,
      items: items.map((n) => ({
        id: n.id,
        title: n.title,
        body: n.body,
        kind: n.kind,
        readAt: n.readAt,
        createdAt: n.createdAt,
      })),
    });
  } catch (err) {
    return jsonError(err);
  }
}

export async function PATCH(req: Request) {
  try {
    await assertCsrf(req);
    const user = await requireUser();
    const body = await parseJsonBody(req, MarkReadSchema);
    const now = new Date();

    if (body.markAllRead) {
      await withTenantTx(user.id, (tx) =>
        tx
          .update(notifications)
          .set({ readAt: now })
          .where(and(eq(notifications.userId, user.id), isNull(notifications.readAt))),
      );
      return jsonOk({ markedAllRead: true });
    }

    const updated = await withTenantTx(user.id, async (tx) => {
      const [row] = await tx
        .update(notifications)
        .set({ readAt: now })
        .where(and(eq(notifications.id, body.notificationId!), eq(notifications.userId, user.id)))
        .returning({ id: notifications.id });
      return row ?? null;
    });

    if (!updated) throw new AppError(404, 'not_found', 'Notification not found.');
    return jsonOk({ id: updated.id, readAt: now });
  } catch (err) {
    return jsonError(err);
  }
}
