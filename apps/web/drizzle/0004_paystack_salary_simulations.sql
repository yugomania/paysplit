CREATE TABLE IF NOT EXISTS "paystack_salary_simulations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "admin_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
  "target_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "amount_minor" bigint NOT NULL CHECK ("amount_minor" > 0),
  "currency" text DEFAULT 'NGN' NOT NULL,
  "reference" text NOT NULL UNIQUE,
  "purpose" text DEFAULT 'SANDBOX_SALARY_SIMULATION' NOT NULL,
  "paystack_access_code" text,
  "paystack_authorization_url" text,
  "status" text DEFAULT 'PENDING' NOT NULL,
  "salary_credit_id" uuid REFERENCES "salary_credits"("id"),
  "execution_id" uuid REFERENCES "split_executions"("id"),
  "failure_reason" text,
  "completed_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "paystack_salary_simulations_target_idx" ON "paystack_salary_simulations" ("target_user_id", "created_at" DESC);
--> statement-breakpoint
ALTER TABLE "paystack_salary_simulations" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS admin_only ON "paystack_salary_simulations";
--> statement-breakpoint
CREATE POLICY admin_only ON "paystack_salary_simulations" FOR ALL TO paysplit_app
  USING (current_setting('app.is_admin', true) = 'true')
  WITH CHECK (current_setting('app.is_admin', true) = 'true');
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "paystack_salary_simulations" TO paysplit_app;
