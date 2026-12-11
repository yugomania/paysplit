-- Reject empty ledger_transactions (must have at least one balanced ledger_entries pair at commit)
CREATE OR REPLACE FUNCTION enforce_ledger_tx_non_empty()
RETURNS TRIGGER AS $$
DECLARE
  entry_count BIGINT;
BEGIN
  SELECT COUNT(*) INTO entry_count
  FROM ledger_entries
  WHERE transaction_id = NEW.id;

  IF entry_count < 2 THEN
    RAISE EXCEPTION 'Ledger transaction % is empty or incomplete (entries=%)', NEW.id, entry_count;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_ledger_tx_non_empty ON ledger_transactions;
CREATE CONSTRAINT TRIGGER trg_ledger_tx_non_empty
AFTER INSERT ON ledger_transactions
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION enforce_ledger_tx_non_empty();
