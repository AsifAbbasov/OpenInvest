package verticalslice

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
)

var (
	ErrValuationCommandUnavailable = errors.New("valuation command protocol is unavailable")
	ErrValuationCommandFenced      = errors.New("valuation command fenced")
	ErrValuationCommandCancelled   = errors.New("valuation command cancelled")
	ErrValuationReplayExpired      = errors.New("valuation replay expired")
)

type ValuationFence struct {
	Revision   int64
	Generation *int64
}

func (f ValuationFence) String() string {
	g := "none"
	if f.Generation != nil {
		g = strconv.FormatInt(*f.Generation, 10)
	}
	return fmt.Sprintf("v2:%d:%s", f.Revision, g)
}
func ParseValuationFence(raw string) (ValuationFence, error) {
	p := strings.Split(raw, ":")
	bad := fmt.Errorf("%w: invalid valuation fence", ErrInvalidInput)
	if len(p) != 3 || p[0] != "v2" {
		return ValuationFence{}, bad
	}
	n, e := strconv.ParseInt(p[1], 10, 64)
	if e != nil || n < 0 {
		return ValuationFence{}, bad
	}
	f := ValuationFence{Revision: n}
	if p[2] != "none" {
		g, e := strconv.ParseInt(p[2], 10, 64)
		if e != nil || g <= 0 {
			return ValuationFence{}, bad
		}
		f.Generation = &g
	}
	if f.String() != raw {
		return ValuationFence{}, bad
	}
	return f, nil
}
func ValidValuationUUID(s string) bool {
	v, e := uuid.Parse(s)
	return e == nil && v != uuid.Nil && v.String() == s
}
func ValidValuationHash(s string) bool {
	b, e := hex.DecodeString(s)
	return e == nil && len(b) == 32 && hex.EncodeToString(b) == s
}

type ValuationCommandState struct {
	AssetID         string  `json:"assetId"`
	Fence           string  `json:"fence"`
	LegacyCutoverID *string `json:"legacyCutoverId"`
}
type ValuationReceipt struct {
	Status           string     `json:"status"`
	CommandID        string     `json:"commandId"`
	Method           string     `json:"method,omitempty"`
	IntentHash       string     `json:"intentHash,omitempty"`
	BaseFence        string     `json:"baseFence,omitempty"`
	AdvancedRevision *string    `json:"advancedRevision"`
	TerminalAt       *time.Time `json:"terminalAt"`
	ReplayAvailable  bool       `json:"replayAvailable"`
}
type ValuationCommand struct {
	SubjectID, PublicUserID, PortfolioID, Ticker, CommandID, Method, Fence, IntentHash string
	Request                                                                            ManualValuationRequest
	Cancel                                                                             bool
}
type ValuationReplayBuilder func(PortfolioPositionsProjection) (CommandReplayArtifact, error)
type ValuationCommandStore interface {
	ValuationState(context.Context, string, string, string) (ValuationCommandState, error)
	ValuationStatus(context.Context, string, string, string, string) (ValuationReceipt, error)
	ExecuteValuationCommand(context.Context, ValuationCommand, ValuationReplayBuilder) (ValuationReceipt, CommandReplayArtifact, error)
}

func ValuationIntentHash(c ValuationCommand, assetID string) (string, error) {
	var payload any
	if c.Method == "PUT" {
		payload = []string{c.Request.Price.Amount.String(), RUB, c.Request.AsOfDate}
	}
	raw, e := json.Marshal([]any{"qa05-v2", c.PublicUserID, c.PortfolioID, assetID, c.Method, c.Fence, payload})
	if e != nil {
		return "", e
	}
	h := sha256.Sum256(raw)
	return hex.EncodeToString(h[:]), nil
}
func validValuationScope(subject, portfolio, ticker string) bool {
	return ValidValuationUUID(subject) && ValidValuationUUID(portfolio) && tickerPattern.MatchString(ticker)
}
func (s *Service) ValuationState(ctx context.Context, subject, portfolio, ticker string) (ValuationCommandState, error) {
	if !validValuationScope(subject, portfolio, ticker) {
		return ValuationCommandState{}, ErrNotFound
	}
	v, ok := s.store.(ValuationCommandStore)
	if !ok {
		return ValuationCommandState{}, ErrValuationCommandUnavailable
	}
	return v.ValuationState(ctx, subject, portfolio, ticker)
}
func (s *Service) ValuationStatus(ctx context.Context, subject, portfolio, ticker, id string) (ValuationReceipt, error) {
	if !validValuationScope(subject, portfolio, ticker) {
		return ValuationReceipt{}, ErrNotFound
	}
	if !ValidValuationUUID(id) {
		return ValuationReceipt{}, ErrInvalidInput
	}
	v, ok := s.store.(ValuationCommandStore)
	if !ok {
		return ValuationReceipt{}, ErrValuationCommandUnavailable
	}
	return v.ValuationStatus(ctx, subject, portfolio, ticker, id)
}
func (s *Service) ExecuteValuationCommand(ctx context.Context, c ValuationCommand, build ValuationReplayBuilder) (ValuationReceipt, CommandReplayArtifact, error) {
	var r ValuationReceipt
	var a CommandReplayArtifact
	if !validValuationScope(c.SubjectID, c.PortfolioID, c.Ticker) {
		return r, a, ErrNotFound
	}
	if !ValidValuationUUID(c.PublicUserID) || !ValidValuationUUID(c.CommandID) || (c.Method != "PUT" && c.Method != "DELETE") {
		return r, a, ErrInvalidInput
	}
	if _, e := ParseValuationFence(c.Fence); e != nil {
		return r, a, e
	}
	if c.Cancel {
		if !ValidValuationHash(c.IntentHash) {
			return r, a, ErrInvalidInput
		}
	} else if c.Method == "PUT" {
		if c.Request.Price.Currency != RUB || !c.Request.Price.Amount.IsPositive() || !c.Request.Price.Amount.FitsStorage() {
			return r, a, ErrInvalidInput
		}
		if d, e := time.Parse("2006-01-02", c.Request.AsOfDate); e != nil || d.Year() < 1 || d.Format("2006-01-02") != c.Request.AsOfDate {
			return r, a, ErrInvalidInput
		}
	}
	v, ok := s.store.(ValuationCommandStore)
	if !ok {
		return r, a, ErrValuationCommandUnavailable
	}
	return v.ExecuteValuationCommand(ctx, c, build)
}
