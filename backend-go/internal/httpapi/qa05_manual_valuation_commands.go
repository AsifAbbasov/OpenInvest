package httpapi

import (
	"errors"
	"github.com/gofiber/fiber/v3"
	"github.com/openinvest/openinvest/backend-go/internal/auth"
	v "github.com/openinvest/openinvest/backend-go/internal/verticalslice"
	"net/http"
)

func valuationError(c fiber.Ctx, meta metaDTO, e error) error {
	switch {
	case errors.Is(e, v.ErrValuationCommandUnavailable):
		return writeErrorWithMeta(c, meta, 503, "SERVICE_NOT_READY", "Valuation command protocol unavailable")
	case errors.Is(e, v.ErrValuationCommandFenced):
		return writeErrorWithMeta(c, meta, 409, "VALUATION_COMMAND_FENCED", "Valuation command fenced")
	case errors.Is(e, v.ErrValuationCommandCancelled):
		return writeErrorWithMeta(c, meta, 409, "VALUATION_COMMAND_CANCELLED", "Valuation command cancelled")
	case errors.Is(e, v.ErrValuationReplayExpired):
		return writeErrorWithMeta(c, meta, 410, "VALUATION_REPLAY_EXPIRED", "Valuation replay expired")
	default:
		return writeMappedErrorWithMeta(c, meta, e)
	}
}
func (api *API) valuationCommandState(c fiber.Ctx) error {
	meta := requestMeta(c)
	subject, e := api.subjectID(c)
	if e != nil {
		return valuationError(c, meta, e)
	}
	p, e := transactionRouteUUID(c, "portfolioId")
	if e != nil {
		return valuationError(c, meta, e)
	}
	release, e := api.acquireExpensiveRead(subject)
	if e != nil {
		return valuationError(c, meta, e)
	}
	defer release()
	result, e := api.service.ValuationState(c.Context(), subject, p, c.Params("ticker"))
	if e != nil {
		return valuationError(c, meta, e)
	}
	return writeOK(c, result)
}
func (api *API) valuationCommandStatus(c fiber.Ctx) error {
	meta := requestMeta(c)
	subject, e := api.subjectID(c)
	if e != nil {
		return valuationError(c, meta, e)
	}
	p, e := transactionRouteUUID(c, "portfolioId")
	if e != nil {
		return valuationError(c, meta, e)
	}
	result, e := api.service.ValuationStatus(c.Context(), subject, p, c.Params("ticker"), c.Params("commandId"))
	if e != nil {
		return valuationError(c, meta, e)
	}
	return writeOK(c, result)
}
func (api *API) valuationIdentity(c fiber.Ctx) (string, string, error) {
	if api.auth != nil {
		if token := bearerToken(c.Get("Authorization")); token != "" {
			return api.auth.ValuationCommandIdentity(token)
		}
		if !api.auth.AllowsDevelopmentBypass() {
			return "", "", auth.ErrInvalidSession
		}
	} else if !api.allowDevelopmentSubject {
		return "", "", auth.ErrInvalidSession
	}
	subject := developmentSubjectID()
	return subject, subject, nil
}
func (api *API) executeValuationCommand(c fiber.Ctx, method string) error {
	meta := requestMeta(c)
	subject, publicID, e := api.valuationIdentity(c)
	if e != nil {
		return valuationError(c, meta, e)
	}
	p, e := transactionRouteUUID(c, "portfolioId")
	if e != nil {
		return valuationError(c, meta, e)
	}
	cmd := v.ValuationCommand{SubjectID: subject, PublicUserID: publicID, PortfolioID: p, Ticker: c.Params("ticker"), Method: method, CommandID: c.Get("Idempotency-Key"), Fence: c.Get("X-OpenInvest-Valuation-Fence")}
	if method == "PUT" {
		var req manualValuationRequestDTO
		if e = decodeStrictJSON(c.Request().Body(), &req); e != nil {
			return writeErrorWithMeta(c, meta, 400, "VALIDATION_ERROR", "Invalid JSON request body")
		}
		price, e := parseMoney(req.MarketPrice)
		if e != nil {
			return valuationError(c, meta, e)
		}
		cmd.Request = v.ManualValuationRequest{PortfolioID: p, Ticker: cmd.Ticker, Price: price, AsOfDate: req.AsOfDate}
	} else if len(c.Request().Body()) != 0 {
		return writeErrorWithMeta(c, meta, 400, "VALIDATION_ERROR", "DELETE must not have a body")
	}
	_, a, e := api.service.ExecuteValuationCommand(c.Context(), cmd, func(projection v.PortfolioPositionsProjection) (v.CommandReplayArtifact, error) {
		return buildCommandReplayArtifact(meta, http.StatusOK, mapPortfolioPositions(projection))
	})
	if e != nil {
		return valuationError(c, meta, e)
	}
	return writeCommandReplayArtifact(c, a)
}
func (api *API) cancelValuationCommand(c fiber.Ctx) error {
	meta := requestMeta(c)
	subject, publicID, e := api.valuationIdentity(c)
	if e != nil {
		return valuationError(c, meta, e)
	}
	p, e := transactionRouteUUID(c, "portfolioId")
	if e != nil {
		return valuationError(c, meta, e)
	}
	var req struct {
		Method     string `json:"method"`
		BaseFence  string `json:"baseFence"`
		IntentHash string `json:"intentHash"`
	}
	if e = decodeStrictJSON(c.Request().Body(), &req); e != nil {
		return writeErrorWithMeta(c, meta, 400, "VALIDATION_ERROR", "Invalid JSON request body")
	}
	r, _, e := api.service.ExecuteValuationCommand(c.Context(), v.ValuationCommand{SubjectID: subject, PublicUserID: publicID, PortfolioID: p, Ticker: c.Params("ticker"), CommandID: c.Params("commandId"), Method: req.Method, Fence: req.BaseFence, IntentHash: req.IntentHash, Cancel: true}, nil)
	if e != nil {
		return valuationError(c, meta, e)
	}
	return writeOK(c, r)
}
