package main

func init() {
	requiredOperations["PUT /api/v1/portfolios/{portfolioId}/valuations/{ticker}"] = "upsertManualValuation"
	requiredOperations["DELETE /api/v1/portfolios/{portfolioId}/valuations/{ticker}"] = "clearManualValuation"
	requiredOperations["GET /api/v1/portfolios/{portfolioId}/valuations/{ticker}/command-state"] = "getValuationCommandState"
	requiredOperations["GET /api/v1/portfolios/{portfolioId}/valuations/{ticker}/commands/{commandId}"] = "getValuationCommandStatus"
	requiredOperations["POST /api/v1/portfolios/{portfolioId}/valuations/{ticker}/commands/{commandId}/cancel"] = "cancelValuationCommand"
	requiredSchemas = append(requiredSchemas,
		"ManualValuationRequest",
		"ValuationFence", "ValuationCommandState", "ValuationCommandReceipt", "ValuationCancelRequest",
		"MarketValuationAvailable",
		"MarketValuation",
		"PortfolioValuationSummary",
	)
}
