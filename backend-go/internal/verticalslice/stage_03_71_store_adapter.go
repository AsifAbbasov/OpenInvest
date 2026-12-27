package verticalslice

import "context"

type stage371StoreAdapter struct {
	Store
}

func adaptStage371Store(store Store) Store {
	if store == nil {
		return store
	}
	return &stage371StoreAdapter{Store: store}
}

// RuntimeIntegrityStore separates controlled startup integrity validation from cheap request readiness.
type RuntimeIntegrityStore interface {
	ValidateRuntimeIntegrity(ctx context.Context) error
}

type OINew04ReadyStore interface {
	StageOINew04Ready(ctx context.Context) error
}

func (adapter *stage371StoreAdapter) Ping(ctx context.Context) error {
	return adapter.Store.Ping(ctx)
}

func (adapter *stage371StoreAdapter) ValidateRuntimeIntegrity(ctx context.Context) error {
	stage371, ok := adapter.Store.(Stage371ReadyStore)
	if !ok {
		return ErrRuntimeIntegrityUnavailable
	}
	if err := stage371.Stage371Ready(ctx); err != nil {
		return err
	}
	stage376, ok := adapter.Store.(Stage376ReadyStore)
	if !ok {
		return ErrRuntimeIntegrityUnavailable
	}
	if err := stage376.Stage376Ready(ctx); err != nil {
		return err
	}
	oiNew04, ok := adapter.Store.(OINew04ReadyStore)
	if !ok {
		return ErrRuntimeIntegrityUnavailable
	}
	return oiNew04.StageOINew04Ready(ctx)
}

func (adapter *stage371StoreAdapter) GetPortfolioSummary(
	ctx context.Context,
	subjectID string,
	portfolioID string,
	asOfDate string,
) (PortfolioSummary, error) {
	if stageStore, ok := adapter.Store.(Stage371SummaryStore); ok {
		return stageStore.GetPortfolioSummaryStage371(ctx, subjectID, portfolioID, asOfDate)
	}
	return adapter.Store.GetPortfolioSummary(ctx, subjectID, portfolioID, asOfDate)
}

func (adapter *stage371StoreAdapter) GetPortfolioPositions(
	ctx context.Context,
	subjectID string,
	portfolioID string,
	asOfDate string,
) (PortfolioPositionsProjection, error) {
	positionsStore, ok := adapter.Store.(PortfolioPositionsStore)
	if !ok {
		return PortfolioPositionsProjection{}, ErrPositionProjectionUnavailable
	}
	return positionsStore.GetPortfolioPositions(ctx, subjectID, portfolioID, asOfDate)
}

func (adapter *stage371StoreAdapter) GetPortfolioCashFlow(
	ctx context.Context,
	subjectID string,
	portfolioID string,
	fromDate string,
	toDate string,
) (PortfolioCashFlowProjection, error) {
	cashFlowStore, ok := adapter.Store.(PortfolioCashFlowStore)
	if !ok {
		return PortfolioCashFlowProjection{}, ErrCashFlowProjectionUnavailable
	}
	return cashFlowStore.GetPortfolioCashFlow(ctx, subjectID, portfolioID, fromDate, toDate)
}

func (adapter *stage371StoreAdapter) UpsertManualValuation(
	ctx context.Context,
	subjectID string,
	request ManualValuationRequest,
) error {
	store, ok := adapter.Store.(ManualValuationStore)
	if !ok {
		return ErrManualValuationUnavailable
	}
	return store.UpsertManualValuation(ctx, subjectID, request)
}

func (adapter *stage371StoreAdapter) ClearManualValuation(
	ctx context.Context,
	subjectID string,
	portfolioID string,
	ticker string,
) error {
	store, ok := adapter.Store.(ManualValuationStore)
	if !ok {
		return ErrManualValuationUnavailable
	}
	return store.ClearManualValuation(ctx, subjectID, portfolioID, ticker)
}

func (adapter *stage371StoreAdapter) AppendTransaction(
	ctx context.Context,
	command CommandContext,
	request AppendTransactionRequest,
) (Transaction, error) {
	if stageStore, ok := adapter.Store.(Stage371TransactionStore); ok {
		return stageStore.AppendTransactionStage371(ctx, command, request)
	}
	return adapter.Store.AppendTransaction(ctx, command, request)
}

func (adapter *stage371StoreAdapter) AppendImportedTransactions(
	ctx context.Context,
	command CommandContext,
	request AppendImportBatchRequest,
) ([]Transaction, error) {
	if stageStore, ok := adapter.Store.(Stage371ImportStore); ok {
		return stageStore.AppendImportedTransactionsStage371(ctx, command, request)
	}
	return adapter.Store.AppendImportedTransactions(ctx, command, request)
}

func (adapter *stage371StoreAdapter) CreatePortfolioWithReplay(
	ctx context.Context,
	command CommandContext,
	request CreatePortfolioRequest,
	build PortfolioReplayBuilder,
) (Portfolio, CommandReplayArtifact, error) {
	replayStore, ok := adapter.Store.(ReplayStore)
	if !ok {
		return Portfolio{}, CommandReplayArtifact{}, ErrReplayUnavailable
	}
	return replayStore.CreatePortfolioWithReplay(ctx, command, request, build)
}

func (adapter *stage371StoreAdapter) AppendTransactionWithReplay(
	ctx context.Context,
	command CommandContext,
	request AppendTransactionRequest,
	build TransactionReplayBuilder,
) (Transaction, CommandReplayArtifact, error) {
	if stageStore, ok := adapter.Store.(Stage371TransactionReplayStore); ok {
		return stageStore.AppendTransactionWithReplayStage371(ctx, command, request, build)
	}
	replayStore, ok := adapter.Store.(ReplayStore)
	if !ok {
		return Transaction{}, CommandReplayArtifact{}, ErrReplayUnavailable
	}
	return replayStore.AppendTransactionWithReplay(ctx, command, request, build)
}

func (adapter *stage371StoreAdapter) AppendImportedTransactionsWithReplay(
	ctx context.Context,
	command CommandContext,
	request AppendImportBatchRequest,
	build ImportedTransactionsReplayBuilder,
) ([]Transaction, CommandReplayArtifact, error) {
	if stageStore, ok := adapter.Store.(Stage371ImportReplayStore); ok {
		return stageStore.AppendImportedTransactionsWithReplayStage371(ctx, command, request, build)
	}
	replayStore, ok := adapter.Store.(ReplayStore)
	if !ok {
		return nil, CommandReplayArtifact{}, ErrReplayUnavailable
	}
	return replayStore.AppendImportedTransactionsWithReplay(ctx, command, request, build)
}

func (adapter *stage371StoreAdapter) AppendImportedTransactionsWithOutcome(
	ctx context.Context,
	command CommandContext,
	request AppendImportBatchRequest,
) (ImportAppendOutcome, error) {
	if stageStore, ok := adapter.Store.(Stage371ImportOutcomeStore); ok {
		return stageStore.AppendImportedTransactionsWithOutcomeStage371(ctx, command, request)
	}
	outcomeStore, ok := adapter.Store.(ImportAppendOutcomeStore)
	if !ok {
		return ImportAppendOutcome{}, ErrImportOutcomeUnavailable
	}
	return outcomeStore.AppendImportedTransactionsWithOutcome(ctx, command, request)
}

func (adapter *stage371StoreAdapter) AppendImportedTransactionsWithOutcomeReplay(
	ctx context.Context,
	command CommandContext,
	request AppendImportBatchRequest,
	build ImportedTransactionsOutcomeReplayBuilder,
) ([]Transaction, CommandReplayArtifact, error) {
	if stageStore, ok := adapter.Store.(Stage371ImportOutcomeReplayStore); ok {
		return stageStore.AppendImportedTransactionsWithOutcomeReplayStage371(ctx, command, request, build)
	}
	replayStore, ok := adapter.Store.(ImportOutcomeReplayStore)
	if !ok {
		return nil, CommandReplayArtifact{}, ErrReplayUnavailable
	}
	return replayStore.AppendImportedTransactionsWithOutcomeReplay(ctx, command, request, build)
}

func (adapter *stage371StoreAdapter) LookupReplayArtifact(
	ctx context.Context,
	command CommandContext,
	method string,
) (CommandReplayArtifact, bool, error) {
	lookupStore, ok := adapter.Store.(ReplayLookupStore)
	if !ok {
		return CommandReplayArtifact{}, false, ErrReplayUnavailable
	}
	return lookupStore.LookupReplayArtifact(ctx, command, method)
}

func (adapter *stage371StoreAdapter) CalculateDividendWithReplay(
	ctx context.Context,
	command CommandContext,
	calculation DividendCalculation,
	build DividendReplayBuilder,
) (DividendCalculation, CommandReplayArtifact, error) {
	replayStore, ok := adapter.Store.(DividendReplayStore)
	if !ok {
		return DividendCalculation{}, CommandReplayArtifact{}, ErrReplayUnavailable
	}
	return replayStore.CalculateDividendWithReplay(ctx, command, calculation, build)
}

func (adapter *stage371StoreAdapter) ValuationState(ctx context.Context, subject, portfolio, ticker string) (ValuationCommandState, error) {
	v, ok := adapter.Store.(ValuationCommandStore)
	if !ok {
		return ValuationCommandState{}, ErrValuationCommandUnavailable
	}
	return v.ValuationState(ctx, subject, portfolio, ticker)
}
func (adapter *stage371StoreAdapter) ValuationStatus(ctx context.Context, subject, portfolio, ticker, id string) (ValuationReceipt, error) {
	v, ok := adapter.Store.(ValuationCommandStore)
	if !ok {
		return ValuationReceipt{}, ErrValuationCommandUnavailable
	}
	return v.ValuationStatus(ctx, subject, portfolio, ticker, id)
}
func (adapter *stage371StoreAdapter) ExecuteValuationCommand(ctx context.Context, c ValuationCommand, build ValuationReplayBuilder) (ValuationReceipt, CommandReplayArtifact, error) {
	v, ok := adapter.Store.(ValuationCommandStore)
	if !ok {
		return ValuationReceipt{}, CommandReplayArtifact{}, ErrValuationCommandUnavailable
	}
	return v.ExecuteValuationCommand(ctx, c, build)
}
