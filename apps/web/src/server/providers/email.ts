import nodemailer, { type Transporter } from 'nodemailer';
import { eq, sql } from 'drizzle-orm';
import { db, emailOutbox } from '../db';
import type { EmailProvider } from './ports';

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

export async function enqueueEmail(input: {
  dedupeKey: string;
  toEmail: string;
  template: string;
  subject: string;
  html: string;
  text: string;
}): Promise<void> {
  await db
    .insert(emailOutbox)
    .values({
      dedupeKey: input.dedupeKey,
      toEmail: input.toEmail,
      template: input.template,
      subject: input.subject,
      payload: { html: input.html, text: input.text },
      status: 'PENDING',
    })
    .onConflictDoNothing({ target: emailOutbox.dedupeKey });
}

export async function drainEmailOutbox(limit = 10): Promise<{ sent: number; failed: number }> {
  const pending = await db
    .select()
    .from(emailOutbox)
    .where(eq(emailOutbox.status, 'PENDING'))
    .limit(limit);

  let sent = 0;
  let failed = 0;

  for (const row of pending) {
    const payload = row.payload as { html?: string; text?: string };
    try {
      await emailProvider.send({
        to: row.toEmail,
        subject: row.subject,
        html: payload.html ?? '',
        text: payload.text ?? '',
      });
      await db
        .update(emailOutbox)
        .set({ status: 'SENT', sentAt: new Date(), attempts: sql`${emailOutbox.attempts} + 1` })
        .where(eq(emailOutbox.id, row.id));
      sent++;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'SMTP error';
      const nextStatus = row.attempts + 1 >= 5 ? 'FAILED' : 'PENDING';
      await db
        .update(emailOutbox)
        .set({
          status: nextStatus,
          attempts: sql`${emailOutbox.attempts} + 1`,
          lastError: msg,
        })
        .where(eq(emailOutbox.id, row.id));
      failed++;
    }
  }
  return { sent, failed };
}
