#!/usr/bin/env node
/**
 * Secure admin bootstrap script.
 * Usage:
 *   node apps/web/scripts/bootstrap-admin.mjs
 * Or with non-secret metadata in env:
 *   ADMIN_EMAIL=admin@example.com ADMIN_FIRST_NAME=Platform ADMIN_LAST_NAME=Admin node apps/web/scripts/bootstrap-admin.mjs
 * Prompts interactively for password (hidden input) when run in a terminal.
 * Requires DATABASE_MIGRATION_URL or DATABASE_URL in environment.
 */
import readline from 'node:readline';
import { Pool } from 'pg';
import { hash } from '@node-rs/argon2';

function promptText(question, defaultValue = '') {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const suffix = defaultValue ? ` [${defaultValue}]` : '';
  return new Promise((resolve) => {
    rl.question(`${question}${suffix}: `, (ans) => {
      rl.close();
      resolve(ans.trim() || defaultValue);
    });
  });
}

function promptHidden(question) {
  return new Promise((resolve, reject) => {
    if (!process.stdin.isTTY) {
      reject(new Error('Interactive TTY required for hidden password prompt.'));
      return;
    }
    process.stdout.write(`${question}: `);
    const stdin = process.stdin;
    const wasRaw = stdin.isRaw;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');

    let value = '';
    const onData = (ch) => {
      for (const char of ch) {
        if (char === '\r' || char === '\n') {
          stdin.setRawMode(Boolean(wasRaw));
          stdin.pause();
          stdin.removeListener('data', onData);
          process.stdout.write('\n');
          resolve(value);
          return;
        }
        if (char === '\u0003') {
          stdin.setRawMode(Boolean(wasRaw));
          stdin.pause();
          stdin.removeListener('data', onData);
          process.stdout.write('\n');
          process.exit(130);
        }
        if (char === '\u007f' || char === '\b') {
          if (value.length > 0) value = value.slice(0, -1);
        } else {
          value += char;
        }
      }
    };
    stdin.on('data', onData);
  });
}

const rawDbUrl = process.env.DATABASE_MIGRATION_URL || process.env.DATABASE_URL;
if (!rawDbUrl) {
  console.error('Error: DATABASE_MIGRATION_URL or DATABASE_URL must be set.');
  process.exit(1);
}

// Preserve strict TLS certificate verification while adopting pg v9-compatible sslmode=verify-full.
const dbUrl = rawDbUrl.replace(/([?&]sslmode=)require\b/i, '$1verify-full');

const email = (
  process.env.ADMIN_EMAIL?.trim() ||
  (process.stdin.isTTY ? await promptText('Admin email') : '')
)
  .trim()
  .toLowerCase();

if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  console.error('Error: A valid ADMIN_EMAIL is required.');
  process.exit(1);
}

const firstName =
  process.env.ADMIN_FIRST_NAME?.trim() ||
  (process.stdin.isTTY ? await promptText('First name', 'Platform') : 'Platform');

const lastName =
  process.env.ADMIN_LAST_NAME?.trim() ||
  (process.stdin.isTTY ? await promptText('Last name', 'Admin') : 'Admin');

let password = process.env.ADMIN_PASSWORD || '';
if (!password && process.stdin.isTTY) {
  password = await promptHidden('Admin password (min 12 chars, hidden)');
  const confirm = await promptHidden('Confirm admin password (hidden)');
  if (password !== confirm) {
    console.error('Error: Passwords do not match.');
    process.exit(1);
  }
}

if (!password || password.length < 12) {
  console.error('Error: Admin password must be at least 12 characters.');
  process.exit(1);
}

const passwordHash = await hash(password, {
  algorithm: 2, // Argon2id
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
});

const pool = new Pool({ connectionString: dbUrl });
const client = await pool.connect();
try {
  await client.query('BEGIN');

  const res = await client.query(
    `INSERT INTO users (role, email, password_hash, first_name, last_name, email_verified_at)
     VALUES ('ADMIN', $1::text, $2::text, $3::text, $4::text, now())
     ON CONFLICT (email) DO UPDATE
       SET role = 'ADMIN',
           password_hash = EXCLUDED.password_hash,
           first_name = EXCLUDED.first_name,
           last_name = EXCLUDED.last_name,
           email_verified_at = COALESCE(users.email_verified_at, now()),
           updated_at = now()
     RETURNING id, email, role`,
    [email, passwordHash, firstName, lastName],
  );

  const admin = res.rows[0];
  await client.query(
    `INSERT INTO audit_logs (actor_user_id, action, target_type, target_id, metadata)
     VALUES ($1::uuid, 'ADMIN_BOOTSTRAPPED', 'user', $2::text, $3::jsonb)`,
    [admin.id, String(admin.id), JSON.stringify({ email: admin.email })],
  );

  await client.query('COMMIT');
  console.log('Admin bootstrapped:', admin.email, admin.id);
} catch (err) {
  await client.query('ROLLBACK').catch(() => {});
  throw err;
} finally {
  client.release();
  await pool.end();
}
