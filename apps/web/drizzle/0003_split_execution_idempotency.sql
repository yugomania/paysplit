ALTER TABLE "split_executions" ADD COLUMN IF NOT EXISTS "idempotency_key" text;
CREATE UNIQUE INDEX IF NOT EXISTS "split_executions_idempotency_key_unique" ON "split_executions" ("idempotency_key");
