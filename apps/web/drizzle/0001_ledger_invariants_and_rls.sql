-- 1. Deferred double-entry balance constraint trigger on ledger_entries
CREATE OR REPLACE FUNCTION enforce_ledger_transaction_balanced()
RETURNS TRIGGER AS $$
DECLARE
  total_debits BIGINT;
  total_credits BIGINT;
BEGIN
  SELECT
    COALESCE(SUM(CASE WHEN direction = 'DEBIT' THEN amount ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN direction = 'CREDIT' THEN amount ELSE 0 END), 0)
  INTO total_debits, total_credits
  FROM ledger_entries
  WHERE transaction_id = NEW.transaction_id;

  IF total_debits <= 0 OR total_debits <> total_credits THEN
    RAISE EXCEPTION 'Unbalanced ledger transaction % (debits=%, credits=%)',
      NEW.transaction_id, total_debits, total_credits;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_ledger_entries_balanced ON ledger_entries;
CREATE CONSTRAINT TRIGGER trg_ledger_entries_balanced
AFTER INSERT ON ledger_entries
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION enforce_ledger_transaction_balanced();
--> statement-breakpoint
-- 2. Immutability triggers on ledger_entries, ledger_transactions, and audit_logs
CREATE OR REPLACE FUNCTION prevent_immutable_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Table % is append-only; % is prohibited', TG_TABLE_NAME, TG_OP;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_ledger_entries_immutable ON ledger_entries;
CREATE TRIGGER trg_ledger_entries_immutable
BEFORE UPDATE OR DELETE ON ledger_entries
FOR EACH ROW
EXECUTE FUNCTION prevent_immutable_mutation();
--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_ledger_transactions_immutable ON ledger_transactions;
CREATE TRIGGER trg_ledger_transactions_immutable
BEFORE UPDATE OR DELETE ON ledger_transactions
FOR EACH ROW
EXECUTE FUNCTION prevent_immutable_mutation();
--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON audit_logs;
CREATE TRIGGER trg_audit_logs_immutable
BEFORE UPDATE OR DELETE ON audit_logs
FOR EACH ROW
EXECUTE FUNCTION prevent_immutable_mutation();
--> statement-breakpoint
-- 3. Least-privilege runtime role (granted to the runtime DB user in Neon)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'paysplit_app') THEN
    CREATE ROLE paysplit_app NOLOGIN;
  END IF;
END
$$;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO paysplit_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO paysplit_app;
REVOKE UPDATE, DELETE, TRUNCATE ON ledger_entries, ledger_transactions, audit_logs FROM paysplit_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO paysplit_app;
--> statement-breakpoint
-- 4. Row-Level Security (enforced for paysplit_app; pooled connections use SET LOCAL inside transactions)
ALTER TABLE kyc_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE salary_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE goal_wallets ENABLE ROW LEVEL SECURITY;
ALTER TABLE beneficiaries ENABLE ROW LEVEL SECURITY;
ALTER TABLE split_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE salary_credits ENABLE ROW LEVEL SECURITY;
ALTER TABLE split_executions ENABLE ROW LEVEL SECURITY;
ALTER TABLE transfers ENABLE ROW LEVEL SECURITY;
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE notification_preferences ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'kyc_profiles',
    'salary_accounts',
    'goal_wallets',
    'beneficiaries',
    'split_rules',
    'salary_credits',
    'split_executions',
    'transfers',
    'notifications',
    'notification_preferences'
  ]
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I FOR ALL TO paysplit_app ' ||
      'USING (current_setting(''app.is_admin'', true) = ''true'' OR user_id = NULLIF(current_setting(''app.current_user_id'', true), '''')::uuid) ' ||
      'WITH CHECK (current_setting(''app.is_admin'', true) = ''true'' OR user_id = NULLIF(current_setting(''app.current_user_id'', true), '''')::uuid)',
      tbl
    );
  END LOOP;
END
$$;
