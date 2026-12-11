import { requireUser } from '@/server/auth';
import { jsonError, jsonOk } from '@/server/http';

export const runtime = 'nodejs';

export async function GET() {
  try {
    const user = await requireUser();
    return jsonOk(user);
  } catch (err) {
    return jsonError(err);
  }
}
