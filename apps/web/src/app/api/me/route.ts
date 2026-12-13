import { requireUser } from '@/server/auth';
import { jsonError, jsonOk } from '@/server/http';
import { getSandboxPublicStatus } from '@/server/sandbox-config';

export const runtime = 'nodejs';

export async function GET() {
  try {
    const user = await requireUser();
    return jsonOk({
      ...user,
      sandboxMode: getSandboxPublicStatus(),
    });
  } catch (err) {
    return jsonError(err);
  }
}
