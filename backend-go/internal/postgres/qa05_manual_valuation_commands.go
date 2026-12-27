package postgres

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"math"
	"strconv"
	"time"

	v "github.com/openinvest/openinvest/backend-go/internal/verticalslice"
)

// Both read methods use a coherent snapshot and verify ownership before returning any receipt.
func valuationTarget(ctx context.Context, tx *sql.Tx, portfolio, ticker string) (string, v.ValuationFence, rebuiltPortfolioPosition, error) {
	var asset string
	var f v.ValuationFence
	var target rebuiltPortfolioPosition
	if e := tx.QueryRowContext(ctx, `SELECT id::text FROM investment.assets WHERE ticker=$1`, ticker).Scan(&asset); e != nil {
		if errors.Is(e, sql.ErrNoRows) {
			e = ErrNotFound
		}
		return asset, f, target, e
	}
	if e := tx.QueryRowContext(ctx, `SELECT COALESCE(max(advanced_revision),0) FROM investment.manual_valuation_command_receipts WHERE portfolio_id=$1 AND asset_id=$2`, portfolio, asset).Scan(&f.Revision); e != nil {
		return asset, f, target, e
	}
	target, e := currentOpenPositionByTickerTx(ctx, tx, portfolio, ticker)
	if e == nil {
		if target.PositionGeneration <= 0 {
			return asset, f, target, ErrLedgerSequenceUnavailable
		}
		g := target.PositionGeneration
		f.Generation = &g
	} else if !errors.Is(e, v.ErrNotFound) {
		return asset, f, target, e
	}
	return asset, f, target, nil
}
func valuationCutover(ctx context.Context, tx *sql.Tx) (*string, error) {
	var id string
	e := tx.QueryRowContext(ctx, `SELECT cutover_id::text FROM investment.manual_valuation_cutover WHERE singleton AND protocol_version=2`).Scan(&id)
	if errors.Is(e, sql.ErrNoRows) {
		return nil, nil
	}
	if e != nil {
		return nil, e
	}
	return &id, nil
}
func (s *Store) ValuationState(ctx context.Context, subject, portfolio, ticker string) (v.ValuationCommandState, error) {
	var result v.ValuationCommandState
	tx, e := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: true})
	if e != nil {
		return result, e
	}
	defer rollback(tx)
	if _, e = getPortfolioTx(ctx, tx, subject, portfolio); e != nil {
		return result, e
	}
	asset, f, _, e := valuationTarget(ctx, tx, portfolio, ticker)
	if e != nil {
		return result, e
	}
	cut, e := valuationCutover(ctx, tx)
	if e != nil {
		return result, e
	}
	result = v.ValuationCommandState{AssetID: asset, Fence: f.String(), LegacyCutoverID: cut}
	return result, tx.Commit()
}

type valuationBinding struct {
	Portfolio, Asset string
	Receipt          v.ValuationReceipt
	ReplayExpiresAt  sql.NullTime
}

func valuationReceipt(ctx context.Context, tx *sql.Tx, subject, id string) (valuationBinding, error) {
	var b valuationBinding
	var f v.ValuationFence
	var generation, advanced sql.NullInt64
	var terminal time.Time
	b.Receipt.CommandID = id
	e := tx.QueryRowContext(ctx, `SELECT portfolio_id::text,asset_id::text,method,encode(request_hash,'hex'),base_revision,base_position_generation,terminal_state,advanced_revision,terminal_at,replay_expires_at FROM investment.manual_valuation_command_receipts WHERE principal_id=$1 AND command_id=$2`, subject, id).Scan(&b.Portfolio, &b.Asset, &b.Receipt.Method, &b.Receipt.IntentHash, &f.Revision, &generation, &b.Receipt.Status, &advanced, &terminal, &b.ReplayExpiresAt)
	if errors.Is(e, sql.ErrNoRows) {
		b.Receipt.Status = "UNKNOWN"
		return b, nil
	}
	if e != nil {
		return b, e
	}
	if generation.Valid {
		f.Generation = &generation.Int64
	}
	b.Receipt.BaseFence = f.String()
	if advanced.Valid {
		x := strconv.FormatInt(advanced.Int64, 10)
		b.Receipt.AdvancedRevision = &x
	}
	b.Receipt.TerminalAt = &terminal
	return b, nil
}
func valuationReplayContext(subject, portfolio, ticker, id, hash string) v.CommandContext {
	return v.CommandContext{SubjectID: subject, IdempotencyKey: id, RequestHash: hash, RequestPath: "/api/v1/portfolios/" + portfolio + "/valuations/" + ticker}
}

// Durable expiry distinguishes a genuinely expired replay from missing/corrupt storage.
func valuationReplay(ctx context.Context, tx *sql.Tx, b valuationBinding, command v.CommandContext, method string) (v.CommandReplayArtifact, bool, error) {
	var a v.CommandReplayArtifact
	if !b.ReplayExpiresAt.Valid {
		return a, false, fmt.Errorf("committed valuation receipt lacks expiry")
	}
	now, e := databaseWallClock(ctx, tx)
	if e != nil {
		return a, false, e
	}
	if !now.Before(b.ReplayExpiresAt.Time) {
		return a, false, nil
	}
	a, found, e := lookupReplayArtifact(ctx, tx, command, method)
	if e != nil {
		return a, false, e
	}
	if !found {
		now, e = databaseWallClock(ctx, tx)
		if e != nil {
			return a, false, e
		}
		if now.Before(b.ReplayExpiresAt.Time) {
			return a, false, fmt.Errorf("valuation replay missing before durable expiry")
		}
	}
	return a, found, nil
}
func (s *Store) ValuationStatus(ctx context.Context, subject, portfolio, ticker, id string) (v.ValuationReceipt, error) {
	var r v.ValuationReceipt
	tx, e := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: true})
	if e != nil {
		return r, e
	}
	defer rollback(tx)
	if _, e = getPortfolioTx(ctx, tx, subject, portfolio); e != nil {
		return r, e
	}
	var asset string
	if e = tx.QueryRowContext(ctx, `SELECT id::text FROM investment.assets WHERE ticker=$1`, ticker).Scan(&asset); e != nil {
		if errors.Is(e, sql.ErrNoRows) {
			e = ErrNotFound
		}
		return r, e
	}
	b, e := valuationReceipt(ctx, tx, subject, id)
	if e != nil {
		return r, e
	}
	if b.Receipt.Status != "UNKNOWN" && (b.Portfolio != portfolio || b.Asset != asset) {
		return r, ErrIdempotencyConflict
	}
	r = b.Receipt
	if r.Status == "COMMITTED" {
		_, r.ReplayAvailable, e = valuationReplay(ctx, tx, b, valuationReplayContext(subject, portfolio, ticker, id, r.IntentHash), r.Method)
		if e != nil {
			return r, e
		}
	}
	return r, tx.Commit()
}
func insertValuationReceipt(ctx context.Context, tx *sql.Tx, c v.ValuationCommand, asset, hash, state string, f v.ValuationFence, advanced *int64, expiry *time.Time) (v.ValuationReceipt, error) {
	_, e := tx.ExecContext(ctx, `INSERT INTO investment.manual_valuation_command_receipts(principal_id,command_id,portfolio_id,asset_id,method,request_hash,base_revision,base_position_generation,terminal_state,advanced_revision,replay_expires_at) VALUES($1,$2,$3,$4,$5,decode($6,'hex'),$7,$8,$9,$10,$11)`, c.SubjectID, c.CommandID, c.PortfolioID, asset, c.Method, hash, f.Revision, f.Generation, state, advanced, expiry)
	if e != nil {
		return v.ValuationReceipt{}, e
	}
	b, e := valuationReceipt(ctx, tx, c.SubjectID, c.CommandID)
	return b.Receipt, e
}
func (s *Store) ExecuteValuationCommand(ctx context.Context, c v.ValuationCommand, build v.ValuationReplayBuilder) (v.ValuationReceipt, v.CommandReplayArtifact, error) {
	var r v.ValuationReceipt
	var a v.CommandReplayArtifact
	base, e := v.ParseValuationFence(c.Fence)
	if e != nil {
		return r, a, e
	}
	tx, e := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelSerializable})
	if e != nil {
		return r, a, e
	}
	defer rollback(tx)
	// Hash collisions only add serialization; they cannot relax binding checks.
	if _, e = tx.ExecContext(ctx, `SELECT pg_advisory_xact_lock(hashtextextended($1,0))`, "qa05:"+c.SubjectID+":"+c.CommandID); e != nil {
		return r, a, e
	}
	if e = lockPortfolioTx(ctx, tx, c.SubjectID, c.PortfolioID); e != nil {
		return r, a, e
	}
	cut, e := valuationCutover(ctx, tx)
	if e != nil {
		return r, a, e
	}
	if cut == nil {
		return r, a, v.ErrValuationCommandUnavailable
	}
	// Resolve a terminal identity before consulting mutable financial state.
	var asset string
	if e = tx.QueryRowContext(ctx, `SELECT id::text FROM investment.assets WHERE ticker=$1`, c.Ticker).Scan(&asset); e != nil {
		if errors.Is(e, sql.ErrNoRows) {
			e = ErrNotFound
		}
		return r, a, e
	}
	hash := c.IntentHash
	if !c.Cancel {
		hash, e = v.ValuationIntentHash(c, asset)
		if e != nil {
			return r, a, e
		}
	}
	command := valuationReplayContext(c.SubjectID, c.PortfolioID, c.Ticker, c.CommandID, hash)
	b, e := valuationReceipt(ctx, tx, c.SubjectID, c.CommandID)
	if e != nil {
		return r, a, e
	}
	if b.Receipt.Status != "UNKNOWN" {
		r = b.Receipt
		if b.Portfolio != c.PortfolioID || b.Asset != asset || r.Method != c.Method || r.IntentHash != hash || r.BaseFence != c.Fence {
			return r, a, ErrIdempotencyConflict
		}
		if r.Status == "COMMITTED" {
			a, r.ReplayAvailable, e = valuationReplay(ctx, tx, b, command, c.Method)
			if e != nil {
				return r, a, e
			}
		}
		if e = tx.Commit(); e != nil {
			return r, a, e
		}
		if c.Cancel {
			return r, a, nil
		}
		switch r.Status {
		case "COMMITTED":
			if !r.ReplayAvailable {
				return r, a, v.ErrValuationReplayExpired
			}
			return r, a, nil
		case "CANCELLED":
			return r, a, v.ErrValuationCommandCancelled
		case "FENCED":
			return r, a, v.ErrValuationCommandFenced
		}
		return r, a, fmt.Errorf("invalid terminal receipt")
	}
	_, current, target, e := valuationTarget(ctx, tx, c.PortfolioID, c.Ticker)
	if e != nil {
		return r, a, e
	}
	if current.String() != c.Fence || (c.Method == "PUT" && current.Generation == nil) || base.Revision == math.MaxInt64 {
		r, e = insertValuationReceipt(ctx, tx, c, asset, hash, "FENCED", base, nil, nil)
		if e != nil {
			return r, a, e
		}
		if e = tx.Commit(); e != nil {
			return r, a, e
		}
		if c.Cancel {
			return r, a, nil
		}
		return r, a, v.ErrValuationCommandFenced
	}
	advanced := base.Revision + 1
	if c.Cancel {
		r, e = insertValuationReceipt(ctx, tx, c, asset, hash, "CANCELLED", base, &advanced, nil)
		if e != nil {
			return r, a, e
		}
		return r, a, tx.Commit()
	}
	// Never reclaim any short-term row when a durable receipt is missing.
	var exists bool
	if e = tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM investment.command_deduplication WHERE principal_id=$1 AND method=$2 AND canonical_path=$3 AND idempotency_key=$4)`, command.SubjectID, c.Method, command.RequestPath, command.IdempotencyKey).Scan(&exists); e != nil {
		return r, a, e
	}
	if exists {
		return r, a, fmt.Errorf("valuation replay exists without durable receipt")
	}
	reservation, e := reserveReplayCommand(ctx, tx, command, c.Method)
	if e != nil {
		return r, a, e
	}
	if reservation.Duplicate {
		return r, a, fmt.Errorf("unexpected valuation replay")
	}
	if c.Method == "PUT" {
		request := c.Request
		request.PortfolioID = c.PortfolioID
		request.Ticker = c.Ticker
		e = upsertManualValuationTx(ctx, tx, request, target)
	} else {
		e = clearManualValuationTx(ctx, tx, c.PortfolioID, c.Ticker)
	}
	if e != nil {
		return r, a, e
	}
	projection, e := portfolioPositionsProjectionTx(ctx, tx, c.PortfolioID, "")
	if e != nil {
		return r, a, e
	}
	if build == nil {
		return r, a, fmt.Errorf("missing valuation replay builder")
	}
	a, e = build(projection)
	if e != nil {
		return r, a, e
	}
	if e = completeReplayCommand(ctx, tx, reservation.ID, a); e != nil {
		return r, a, e
	}
	var expiry time.Time
	if e = tx.QueryRowContext(ctx, `SELECT expires_at FROM investment.command_deduplication WHERE id=$1`, reservation.ID).Scan(&expiry); e != nil {
		return r, a, e
	}
	r, e = insertValuationReceipt(ctx, tx, c, asset, hash, "COMMITTED", base, &advanced, &expiry)
	if e != nil {
		return r, a, e
	}
	r.ReplayAvailable = true
	return r, a, tx.Commit()
}
