import type {
  ApiResult, ListData, Portfolio, PortfolioCashFlowProjection,
  PortfolioPositionsProjection, PortfolioSummary, Transaction,
} from "../../common/api/openinvest";

type SummaryReadState = {
  portfolio: ApiResult<Portfolio>;
  summary: ApiResult<PortfolioSummary>;
  positions: ApiResult<PortfolioPositionsProjection>;
  cashFlow: ApiResult<PortfolioCashFlowProjection>;
  transactions: ApiResult<ListData<Transaction>>;
};

// A never-funded portfolio has no calculated snapshot (the summary API returns
// NOT_FOUND). Suppress only this expected absence, not a failed companion read,
// another error code, or missing summary for a portfolio with ledger activity.
export function isExpectedEmptySummary(state: SummaryReadState | null, portfolioId: string): boolean {
  if (!state || !state.portfolio.ok || state.portfolio.data.id !== portfolioId ||
      state.summary.ok || state.summary.status !== 404 || state.summary.code !== "NOT_FOUND" ||
      !state.positions.ok || !state.cashFlow.ok || !state.transactions.ok) return false;
  const { positions, cashFlow, transactions } = state;
  return Array.isArray(positions.data.items) && positions.data.items.length === 0 &&
    positions.data.calculation?.inputsAsOf === null &&
    cashFlow.data.portfolioId === portfolioId &&
    Array.isArray(cashFlow.data.periods) && cashFlow.data.periods.length === 0 &&
    cashFlow.data.calculation?.inputsAsOf === null &&
    Array.isArray(transactions.data.items) && transactions.data.items.length === 0 &&
    transactions.data.pagination?.hasMore === false && transactions.data.pagination?.nextCursor === null;
}
