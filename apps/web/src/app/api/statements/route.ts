import { requireVerifiedUser } from '@/server/auth';
import { AppError, jsonError, jsonOk } from '@/server/http';
import { buildAccountStatement, statementToCsv } from '@/server/reporting-service';
import { generateAccountStatementPdf } from '@/server/pdf-service';

export const runtime = 'nodejs';

export async function GET(req: Request) {
  try {
    const user = await requireVerifiedUser();
    const url = new URL(req.url);
    const now = new Date();
    const defaultFrom = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0));

    const fromParam = url.searchParams.get('from');
    const toParam = url.searchParams.get('to');
    const from = fromParam ? new Date(fromParam) : defaultFrom;
    const to = toParam ? new Date(toParam) : now;
    const format = (url.searchParams.get('format') ?? 'json').toLowerCase();

    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) {
      throw new AppError(400, 'invalid_period', 'Provide a valid statement date range.');
    }
    if (!['json', 'csv', 'pdf'].includes(format)) {
      throw new AppError(400, 'invalid_format', 'Supported statement formats are json, csv, and pdf.');
    }

    const stmt = await buildAccountStatement(user.id, from, to);

    if (format === 'csv') {
      const csv = statementToCsv(stmt);
      return new Response(csv, {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="paysplit-statement-${from.toISOString().slice(0, 10)}-to-${to.toISOString().slice(0, 10)}.csv"`,
          'Cache-Control': 'no-store',
        },
      });
    }

    if (format === 'pdf') {
      const pdfBuf = await generateAccountStatementPdf(stmt, {
        name: `${user.firstName} ${user.lastName}`,
        email: user.email,
      });
      return new Response(new Uint8Array(pdfBuf), {
        status: 200,
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `attachment; filename="paysplit-statement-${from.toISOString().slice(0, 10)}-to-${to.toISOString().slice(0, 10)}.pdf"`,
          'Cache-Control': 'no-store',
        },
      });
    }

    return jsonOk(stmt);
  } catch (err) {
    return jsonError(err);
  }
}
