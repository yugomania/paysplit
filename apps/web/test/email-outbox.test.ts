import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { Pool } from 'pg';

vi.mock('server-only', () => ({}));

const sendMailMock = vi.fn(async () => ({ messageId: 'ok' }));
vi.mock('nodemailer', () => ({
  default: {
    createTransport: () => ({
      sendMail: sendMailMock,
    }),
  },
}));

import { db, emailOutbox } from '../src/server/db';
import { drainEmailOutbox, enqueueEmail } from '../src/server/providers/email';

const hasDb = Boolean(process.env.DATABASE_URL && process.env.DATABASE_URL.includes('paysplit_runtime'));

describe.skipIf(!hasDb)('Phase 5: Durable Email Outbox', () => {
  const keys: string[] = [];
  const prevSmtpUser = process.env.SMTP_USER;
  const prevSmtpPass = process.env.SMTP_PASSWORD;

  beforeEach(async () => {
    process.env.SMTP_USER = 'test_smtp_user';
    process.env.SMTP_PASSWORD = 'test_smtp_password';
    sendMailMock.mockReset();
    sendMailMock.mockResolvedValue({ messageId: 'ok' });
    await db.delete(emailOutbox).where(eq(emailOutbox.status, 'PENDING'));
  });

  afterAll(async () => {
    if (prevSmtpUser === undefined) delete process.env.SMTP_USER;
    else process.env.SMTP_USER = prevSmtpUser;
    if (prevSmtpPass === undefined) delete process.env.SMTP_PASSWORD;
    else process.env.SMTP_PASSWORD = prevSmtpPass;
    const migUrl = process.env.DATABASE_MIGRATION_URL;
    if (migUrl && keys.length > 0) {
      const pool = new Pool({ connectionString: migUrl });
      await pool.query('DELETE FROM email_outbox WHERE dedupe_key = ANY($1)', [keys]);
      await pool.end();
    }
  });

  it('deduplicates repeated enqueues and marks SENT on delivery', async () => {
    const key = `outbox_ok_${Date.now()}`;
    keys.push(key);

    await enqueueEmail({
      dedupeKey: key,
      toEmail: 'outbox@test.local',
      template: 'VERIFY_EMAIL',
      subject: 'Test',
      html: '<p>Hi</p>',
      text: 'Hi',
    });
    // Duplicate dedupeKey must be ignored
    await enqueueEmail({
      dedupeKey: key,
      toEmail: 'outbox@test.local',
      template: 'VERIFY_EMAIL',
      subject: 'Test',
      html: '<p>Hi</p>',
      text: 'Hi',
    });

    const rows = await db.select().from(emailOutbox).where(eq(emailOutbox.dedupeKey, key));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.status).toBe('PENDING');

    await drainEmailOutbox(20);
    const [after] = await db.select().from(emailOutbox).where(eq(emailOutbox.dedupeKey, key));
    expect(after!.status).toBe('SENT');
    expect(after!.sentAt).not.toBeNull();
  });

  it('increments attempts on SMTP failure and moves to FAILED after 5 attempts', async () => {
    const key = `outbox_fail_${Date.now()}`;
    keys.push(key);

    sendMailMock.mockRejectedValue(new Error('SMTP 550 temporary failure'));

    await enqueueEmail({
      dedupeKey: key,
      toEmail: 'fail@test.local',
      template: 'SECURITY_ALERT',
      subject: 'Alert',
      html: '<p>Alert</p>',
      text: 'Alert',
    });

    for (let i = 1; i <= 4; i++) {
      await drainEmailOutbox(20);
      const [row] = await db.select().from(emailOutbox).where(eq(emailOutbox.dedupeKey, key));
      expect(row!.attempts).toBe(i);
      expect(row!.status).toBe('PENDING');
    }

    // 5th failure transitions to FAILED
    await drainEmailOutbox(20);
    const [finalRow] = await db.select().from(emailOutbox).where(eq(emailOutbox.dedupeKey, key));
    expect(finalRow!.attempts).toBe(5);
    expect(finalRow!.status).toBe('FAILED');
    expect(finalRow!.lastError).toContain('SMTP 550');
  });
});
