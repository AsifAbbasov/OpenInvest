BEGIN;
SET LOCAL lock_timeout = '5000ms';
SET LOCAL statement_timeout = '30000ms';
CREATE TABLE investment.manual_valuation_command_receipts (
    principal_id UUID NOT NULL REFERENCES investment.subjects(id),
    command_id UUID NOT NULL,
    portfolio_id UUID NOT NULL REFERENCES investment.portfolios(id),
    asset_id UUID NOT NULL REFERENCES investment.assets(id),
    method TEXT NOT NULL CHECK (method IN ('PUT', 'DELETE')),
    request_hash BYTEA NOT NULL CHECK (octet_length(request_hash) = 32),
    base_revision BIGINT NOT NULL CHECK (base_revision >= 0),
    base_position_generation BIGINT CHECK (base_position_generation > 0),
    terminal_state TEXT NOT NULL CHECK (terminal_state IN ('COMMITTED', 'CANCELLED', 'FENCED')),
    advanced_revision BIGINT,
    terminal_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    replay_expires_at TIMESTAMPTZ,
    CHECK ((terminal_state = 'COMMITTED') = (replay_expires_at IS NOT NULL)),
    PRIMARY KEY (principal_id, command_id),
    CHECK ((terminal_state = 'FENCED' AND advanced_revision IS NULL) OR
           (terminal_state IN ('COMMITTED', 'CANCELLED') AND advanced_revision IS NOT NULL AND
            advanced_revision > 0 AND advanced_revision - 1 = base_revision))
);
CREATE UNIQUE INDEX manual_valuation_command_revision_uidx
    ON investment.manual_valuation_command_receipts (portfolio_id, asset_id, advanced_revision)
    WHERE advanced_revision IS NOT NULL;
CREATE TABLE investment.manual_valuation_cutover (
    singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
    cutover_id UUID NOT NULL UNIQUE,
    attested_at TIMESTAMPTZ NOT NULL,
    evidence_sha256 BYTEA NOT NULL CHECK (octet_length(evidence_sha256) = 32),
    protocol_version SMALLINT NOT NULL CHECK (protocol_version = 2)
);
COMMIT;
