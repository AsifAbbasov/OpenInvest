BEGIN;
SET LOCAL lock_timeout = '5000ms';
SET LOCAL statement_timeout = '30000ms';
-- Before activation only: guard the check and inverse with exclusive locks.
LOCK TABLE investment.manual_valuation_cutover, investment.manual_valuation_command_receipts IN ACCESS EXCLUSIVE MODE;
DO $qa05_down_guard$
BEGIN
    IF EXISTS (SELECT 1 FROM investment.manual_valuation_cutover)
       OR EXISTS (SELECT 1 FROM investment.manual_valuation_command_receipts) THEN
        RAISE EXCEPTION 'QA05 DOWN forbidden after attestation or receipt creation';
    END IF;
END;
$qa05_down_guard$;
DROP TABLE investment.manual_valuation_cutover;
DROP INDEX investment.manual_valuation_command_revision_uidx;
DROP TABLE investment.manual_valuation_command_receipts;
COMMIT;
