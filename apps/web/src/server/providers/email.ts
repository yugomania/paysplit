import nodemailer, { type Transporter } from 'nodemailer';
import { and, eq, sql } from 'drizzle-orm';
import { db, emailOutbox, emailTokens, notificationPreferences, withTenantTx } from '../db';
import { decryptString, encryptString, sha256Hex } from '../crypto';
import type { EmailProvider } from './ports';

const SENSITIVE_TEMPLATES = new Set(['VERIFY_EMAIL', 'PASSWORD_RESET']);

class ZeptoMailProvider implements EmailProvider {
  private transporter: Transporter | null = null;

  private getTransporter() {
    if (!this.transporter) {
      const host = process.env.SMTP_HOST ?? 'smtp.zeptomail.com';
      const port = Number(process.env.SMTP_PORT ?? '587');
      const user = process.env.SMTP_USER ?? '';
      const pass = process.env.SMTP_PASSWORD ?? '';
      if (!user || !pass) throw new Error('SMTP credentials are not configured');

      this.transporter = nodemailer.createTransport({
        host,
        port,
        secure: port === 465,
        auth: { user, pass },
      });
    }
    return this.transporter;
  }

  async send(input: { to: string; subject: string; html: string; text: string }): Promise<void> {
    const from = process.env.EMAIL_FROM ?? 'PaySplit <noreply@talentnation.ai>';
    await this.getTransporter().sendMail({
      from,
      to: input.to,
      subject: input.subject,
      html: input.html,
      text: input.text,
    });
  }
}

export const emailProvider = new ZeptoMailProvider();

export function encryptOutboxPayload(template: string, html: string, text: string): Record<string, unknown> {
  if (!SENSITIVE_TEMPLATES.has(template)) {
    return { html, text };
  }
  const blob = encryptString(JSON.stringify({ html, text }));
  return { encrypted: true, blob };
}

export function decryptOutboxPayload(payload: unknown): { html: string; text: string } {
  if (!payload || typeof payload !== 'object') return { html: '', text: '' };
  const p = payload as Record<string, unknown>;
  if (p.redacted === true) return { html: '', text: '' };
  if (p.encrypted === true && typeof p.blob === 'string') {
    const raw = decryptString(p.blob);
    const parsed = JSON.parse(raw) as { html?: string; text?: string };
    return { html: parsed.html ?? '', text: parsed.text ?? '' };
  }
  return {
    html: typeof p.html === 'string' ? p.html : '',
    text: typeof p.text === 'string' ? p.text : '',
  };
}

export async function enqueueEmail(input: {
  dedupeKey: string;
  toEmail: string;
  template: string;
  subject: string;
  html: string;
  text: string;
}): Promise<void> {
  const payload = encryptOutboxPayload(input.template, input.html, input.text);
  await db
    .insert(emailOutbox)
    .values({
      dedupeKey: input.dedupeKey,
      toEmail: input.toEmail,
      template: input.template,
      subject: input.subject,
      payload,
      status: 'PENDING',
    })
    .onConflictDoNothing({ target: emailOutbox.dedupeKey });
}

export async function enqueueOptionalEmail(
  userId: string,
  input: {
    dedupeKey: string;
    toEmail: string;
    template: 'SALARY_RECEIVED' | 'DISBURSEMENT_RECEIPT' | 'TRANSFER_FAILED' | 'MONTHLY_SPLIT_SUMMARY';
    subject: string;
    html: string;
    text: string;
  },
): Promise<boolean> {
  try {
    const [prefs] = await withTenantTx(userId, (tx) =>
      tx
        .select()
        .from(notificationPreferences)
        .where(eq(notificationPreferences.userId, userId))
        .limit(1),
    );

    if (prefs) {
      if (input.template === 'SALARY_RECEIVED' && prefs.salaryReceived === 0) return false;
      if (input.template === 'DISBURSEMENT_RECEIPT' && prefs.disbursementReceipt === 0) return false;
      if (input.template === 'TRANSFER_FAILED' && prefs.failedTransfer === 0) return false;
      if (input.template === 'MONTHLY_SPLIT_SUMMARY' && prefs.monthlySummary === 0) return false;
    }

    await enqueueEmail(input);
    return true;
  } catch {
    // Email notification failure must never corrupt or roll back financial operations
    return false;
  }
}

export async function drainEmailOutbox(limit = 10): Promise<{ sent: number; failed: number }> {
  return db.transaction(async (tx) => {
    // Lock pending rows with SKIP LOCKED inside transaction so concurrent workers cannot double-send.
    const claimedRes = await tx.execute(sql`
      SELECT id, to_email AS "toEmail", template, subject, payload, attempts
      FROM email_outbox
      WHERE status = 'PENDING'
      ORDER BY CASE WHEN template IN ('PASSWORD_RESET', 'VERIFY_EMAIL') THEN 0 ELSE 1 END ASC,
               attempts ASC,
               created_at ASC
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    `);

    const pending = claimedRes.rows as Array<{
      id: string;
      toEmail: string;
      template: string;
      subject: string;
      payload: unknown;
      attempts: number;
    }>;

    let sent = 0;
    let failed = 0;

    for (const row of pending) {
      const { html, text } = decryptOutboxPayload(row.payload);
      const isSensitive = SENSITIVE_TEMPLATES.has(row.template);
      if (isSensitive) {
        const tokenMatch = text.match(/token=([^\s&<>"']+)/);
        if (tokenMatch?.[1]) {
          let rawToken = tokenMatch[1];
          try {
            rawToken = decodeURIComponent(rawToken);
          } catch {
            // keep rawToken as-is if malformed
          }
          const expectedPurpose = row.template === 'VERIFY_EMAIL' ? 'VERIFY_EMAIL' : 'RESET_PASSWORD';
          const [tok] = await tx
            .select({ usedAt: emailTokens.usedAt, expiresAt: emailTokens.expiresAt })
            .from(emailTokens)
            .where(and(eq(emailTokens.tokenHash, sha256Hex(rawToken)), eq(emailTokens.purpose, expectedPurpose)))
            .limit(1);
          if (tok && (tok.usedAt !== null || tok.expiresAt.getTime() <= Date.now())) {
            await tx
              .update(emailOutbox)
              .set({
                status: 'FAILED',
                attempts: sql`${emailOutbox.attempts} + 1`,
                lastError: 'Superseded or expired authentication token',
                payload: { redacted: true, template: row.template },
              })
              .where(eq(emailOutbox.id, row.id));
            failed++;
            continue;
          }
        }
      }
      try {
        await emailProvider.send({
          to: row.toEmail,
          subject: row.subject,
          html,
          text,
        });
        await tx
          .update(emailOutbox)
          .set({
            status: 'SENT',
            sentAt: new Date(),
            attempts: sql`${emailOutbox.attempts} + 1`,
            ...(isSensitive ? { payload: { redacted: true, template: row.template } } : {}),
          })
          .where(eq(emailOutbox.id, row.id));
        sent++;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'SMTP error';
        const nextStatus = row.attempts + 1 >= 5 ? 'FAILED' : 'PENDING';
        await tx
          .update(emailOutbox)
          .set({
            status: nextStatus,
            attempts: sql`${emailOutbox.attempts} + 1`,
            lastError: msg,
            ...(isSensitive && nextStatus === 'FAILED'
              ? { payload: { redacted: true, template: row.template } }
              : {}),
          })
          .where(eq(emailOutbox.id, row.id));
        failed++;
      }
    }
    return { sent, failed };
  });
}
