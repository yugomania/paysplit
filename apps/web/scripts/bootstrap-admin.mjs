#!/usr/bin/env node
/**
 * Secure admin bootstrap script.
 * Usage:
 *   ADMIN_EMAIL=admin@example.com ADMIN_FIRST_NAME=Ada ADMIN_LAST_NAME=Obi ADMIN_PASSWORD=... node apps/web/scripts/bootstrap-admin.mjs
 * Requires DATABASE_MIGRATION_URL or DATABASE_URL in environment.
 */
import { Pool } from 'pg';
import { hash } from '@node-rs/argon2';

const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
const firstName = process.env.ADMIN_FIRST_NAME?.trim() || 'Platform';
const lastName = process.env.ADMIN_LAST_NAME?.trim() || 'Admin';
const password = process.env.ADMIN_PASSWORD;
const dbUrl = process.env.DATABASE_MIGRATION_URL || process.env.DATABASE_URL;

if (!email || !password || password.length < 12) {
  console.error('Error: ADMIN_EMAIL and ADMIN_PASSWORD (min 12 chars) must be set via environment variables.');
  process.exit(1);
}
if (!dbUrl) {
  console.error('Error: DATABASE_MIGRATION_URL or DATABASE_URL must be set.');
  process.exit(1);
}

const passwordHash = await hash(password, {
  algorithm: 2, // Argon2id
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
});

const pool = new Pool({ connectionString: dbUrl });
try {
  const res = await pool.query(
    `INSERT INTO users (role, email, password_hash, first_name, last_name, email_verified_at)
     VALUES ('ADMIN', $1, $2, $3, $4, now())
     ON CONFLICT (email) DO UPDATE
       SET role = 'ADMIN', password_hash = EXCLUDED.password_hash, email_verified_at = COALESCE(users.email_verified_at, now()), updated_at = now()
     RETURNING id, email, role`,
    [email, passwordHash, firstName, lastName],
  );
  const admin = res.rows[0];
  await pool.query(
    `INSERT INTO audit_logs (actor_user_id, action, target_type, target_id, metadata)
     VALUES ($1, 'ADMIN_BOOTSTRAPPED', 'user', $1, $2)`,
    [admin.id, JSON.stringify({ email: admin.email })],
  );
  console.log('Admin bootstrapped:', admin.email, admin.id);
} finally {
  await pool.end();
}
