import { assertCsrf, requireKycApprovedUser } from '@/server/auth';
import { AppError, jsonError } from '@/server/http';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  try {
    await assertCsrf(req);
    await requireKycApprovedUser();
    throw new AppError(501, 'not_enabled_yet', 'Salary account provisioning will be enabled in the Payments milestone.');
  } catch (err) {
    return jsonError(err);
  }
}
