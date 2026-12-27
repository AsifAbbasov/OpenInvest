"use client";

import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { handoffOwnedFocus } from "@/common/presentation/focus-handoff";

import {
  getPortfolio,
  getPortfolioCashFlow,
  getPortfolioPositions,
  getPortfolioReturns,
  getPortfolioSummary,
  listTransactions,
  type ApiResult,
  type ListData,
  type Portfolio,
  type PortfolioCashFlowProjection,
  type PortfolioPositionsProjection,
  type PortfolioReturnProjection,
  type PortfolioSummary,
  type Transaction,
} from "@/common/api/openinvest";
import { formatMoney, formatDateForDisplay } from "@/common/presentation/format";
import { useAuth } from "@/features/auth/components/AuthShell";
import { useLocale } from "@/features/locale/LocaleProvider";
import { AddTransactionForm } from "@/features/portfolio/components/AddTransactionForm";
import { CashFlowIncomeBlock } from "@/features/portfolio/components/CashFlowIncomeBlock";
import { ImportUploadReviewPanel } from "@/features/portfolio/components/ImportUploadReviewPanel";
import { PerformanceBlock } from "@/features/portfolio/components/PerformanceBlock";
import { PositionsBlock } from "@/features/portfolio/components/PositionsBlock";
import { TransactionRepairControls } from "@/features/portfolio/components/TransactionRepairControls";
import { shouldCommitPortfolioLoad, startPortfolioLoad, startPortfolioReadFlight, type PortfolioLoadGuardState, type PortfolioReadFlight } from "@/features/portfolio/loadGuard";
import { subscribeManualValuationChanges } from "@/features/portfolio/manual-valuation-coordinator";
import { isExpectedEmptySummary } from "@/features/portfolio/empty-summary";

type PortfolioDetailSliceProps = {
  portfolioId: string;
};

type PortfolioDetailState = {
  portfolio: ApiResult<Portfolio>;
  summary: ApiResult<PortfolioSummary>;
  positions: ApiResult<PortfolioPositionsProjection>;
  cashFlow: ApiResult<PortfolioCashFlowProjection>;
  transactions: ApiResult<ListData<Transaction>>;
};

type PositionViewMode = "current" | "historical";

export function PortfolioDetailSlice({ portfolioId }: PortfolioDetailSliceProps) {
  const { accessToken, principalId, captureAccess, getCurrentAccessToken } = useAuth();
  const { t, m, label, language } = useLocale();
  const [state, setState] = useState<PortfolioDetailState | null>(null);
  const [positionViewMode, setPositionViewMode] = useState<PositionViewMode>("current");
  const [historicalDate, setHistoricalDate] = useState("");
  const [historicalPositions, setHistoricalPositions] = useState<ApiResult<PortfolioPositionsProjection> | null>(null);
  const [performanceDate, setPerformanceDate] = useState("");
  const [performanceResult, setPerformanceResult] = useState<ApiResult<PortfolioReturnProjection> | null>(null);
  const [isLoadingMoreTransactions, setIsLoadingMoreTransactions] = useState(false);
  const [moreTransactionsError, setMoreTransactionsError] = useState<string | null>(null);
  const loadGuard = useRef<PortfolioLoadGuardState>({ generation: 0, accessToken });
  const loadIdentity = useRef({ principalId, portfolioId });
  const historicalLoadGuard = useRef<PortfolioLoadGuardState>({ generation: 0, accessToken });
  const historicalViewKey = positionViewMode === "historical" ? `AS_OF:${historicalDate}` : "CURRENT";
  const historicalLoadIdentity = useRef({ principalId, portfolioId, viewKey: historicalViewKey });
  const performanceLoadGuard = useRef<PortfolioLoadGuardState>({ generation: 0, accessToken });
  const performanceLoadIdentity = useRef({ principalId, portfolioId, asOfDate: performanceDate });
  const mainReadController = useRef<AbortController | null>(null);
  const mainReadFlight = useRef<PortfolioReadFlight | null>(null);
  const historicalReadController = useRef<AbortController | null>(null);
  const performanceReadController = useRef<AbortController | null>(null);
  loadIdentity.current = { principalId, portfolioId };
  historicalLoadIdentity.current = { principalId, portfolioId, viewKey: historicalViewKey };
  performanceLoadIdentity.current = { principalId, portfolioId, asOfDate: performanceDate };

  const load = useCallback(async (reuse = false) => {
    const principalAtLoad = principalId;
    const portfolioAtLoad = portfolioId;
    if (loadIdentity.current.principalId !== principalAtLoad || loadIdentity.current.portfolioId !== portfolioAtLoad) return;
    const token = getCurrentAccessToken();
    if (!token || !principalAtLoad) return;
    const flight = startPortfolioReadFlight(mainReadFlight, {
      principalId: principalAtLoad, portfolioId: portfolioAtLoad, accessToken: token, sessionOwner: captureAccess,
    }, reuse, async (controller) => {
      const { state: nextGuard, attempt } = startPortfolioLoad(loadGuard.current, token);
      loadGuard.current = nextGuard;
      setState(null);
      setIsLoadingMoreTransactions(false);
      setMoreTransactionsError(null);
      const [portfolio, summary, positions, cashFlow, transactions] = await Promise.all([
        getPortfolio(portfolioId, { accessToken: attempt.accessToken, captureAccess, readSignal: controller.signal }),
        getPortfolioSummary(portfolioId, { accessToken: attempt.accessToken, captureAccess, readSignal: controller.signal }),
        getPortfolioPositions(portfolioId, { accessToken: attempt.accessToken, captureAccess, readSignal: controller.signal }),
        getPortfolioCashFlow(portfolioId, { accessToken: attempt.accessToken, captureAccess, readSignal: controller.signal }),
        listTransactions(portfolioId, { accessToken: attempt.accessToken, captureAccess, readSignal: controller.signal }),
      ]);
      const identityIsCurrent =
        loadIdentity.current.principalId === principalAtLoad && loadIdentity.current.portfolioId === portfolioAtLoad;
      if (!controller.signal.aborted && shouldCommitPortfolioLoad(loadGuard.current, attempt) && identityIsCurrent) {
        setState({ portfolio, summary, positions, cashFlow, transactions });
      }
    });
    // Pagination shares the existing cancellation boundary. Joining a flight
    // must not cancel that same flight, but a replacement must cancel pagination.
    if (mainReadController.current !== flight.controller) {
      mainReadController.current?.abort();
      mainReadController.current = flight.controller;
    }
    await flight.promise;
  }, [principalId, portfolioId, captureAccess, getCurrentAccessToken]);

  const loadHistoricalPositions = useCallback(async () => {
    const principalAtLoad = principalId;
    const portfolioAtLoad = portfolioId;
    const viewKeyAtLoad = positionViewMode === "historical" ? `AS_OF:${historicalDate}` : "CURRENT";
    if (historicalLoadIdentity.current.principalId !== principalAtLoad || historicalLoadIdentity.current.portfolioId !== portfolioAtLoad || historicalLoadIdentity.current.viewKey !== viewKeyAtLoad) return;
    historicalReadController.current?.abort();
    const controller = new AbortController();
    historicalReadController.current = controller;
    const { state: nextGuard, attempt } = startPortfolioLoad(
      historicalLoadGuard.current,
      getCurrentAccessToken(),
    );
    historicalLoadGuard.current = nextGuard;
    setHistoricalPositions(null);

    if (positionViewMode !== "historical" || historicalDate === "") {
      return;
    }

    const positions = await getPortfolioPositions(
      portfolioId,
      { accessToken: attempt.accessToken, captureAccess, readSignal: controller.signal },
      { asOfDate: historicalDate },
    );
    const identityIsCurrent =
      historicalLoadIdentity.current.principalId === principalAtLoad &&
      historicalLoadIdentity.current.portfolioId === portfolioAtLoad &&
      historicalLoadIdentity.current.viewKey === viewKeyAtLoad;
    if (!controller.signal.aborted && shouldCommitPortfolioLoad(historicalLoadGuard.current, attempt) && identityIsCurrent) {
      setHistoricalPositions(positions);
    }
  }, [historicalDate, positionViewMode, principalId, portfolioId, captureAccess, getCurrentAccessToken]);

  const loadPerformance = useCallback(async () => {
    const principalAtLoad = principalId;
    const portfolioAtLoad = portfolioId;
    const asOfDateAtLoad = performanceDate;
    if (performanceLoadIdentity.current.principalId !== principalAtLoad || performanceLoadIdentity.current.portfolioId !== portfolioAtLoad || performanceLoadIdentity.current.asOfDate !== asOfDateAtLoad) return;
    performanceReadController.current?.abort();
    const controller = new AbortController();
    performanceReadController.current = controller;
    const { state: nextGuard, attempt } = startPortfolioLoad(
      performanceLoadGuard.current,
      getCurrentAccessToken(),
    );
    performanceLoadGuard.current = nextGuard;
    setPerformanceResult(null);

    if (asOfDateAtLoad === "") {
      return;
    }

    const returns = await getPortfolioReturns(
      portfolioId,
      { accessToken: attempt.accessToken, captureAccess, readSignal: controller.signal },
      { asOfDate: asOfDateAtLoad },
    );
    const identityIsCurrent =
      performanceLoadIdentity.current.principalId === principalAtLoad &&
      performanceLoadIdentity.current.portfolioId === portfolioAtLoad &&
      performanceLoadIdentity.current.asOfDate === asOfDateAtLoad;
    if (!controller.signal.aborted && shouldCommitPortfolioLoad(performanceLoadGuard.current, attempt) && identityIsCurrent) {
      setPerformanceResult(returns);
    }
  }, [performanceDate, principalId, portfolioId, captureAccess, getCurrentAccessToken]);

  function invalidateHistoricalLoad() {
    historicalReadController.current?.abort();
    historicalLoadGuard.current = {
      ...historicalLoadGuard.current,
      generation: historicalLoadGuard.current.generation + 1,
    };
  }

  function invalidatePerformanceLoad() {
    performanceReadController.current?.abort();
    performanceLoadGuard.current = {
      ...performanceLoadGuard.current,
      generation: performanceLoadGuard.current.generation + 1,
    };
  }

  useEffect(() => {
    let active = true;
    queueMicrotask(() => { if (active) void load(); });
    return () => {
      active = false;
      mainReadController.current?.abort();
    };
  }, [load]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => { if (active) void loadHistoricalPositions(); });
    return () => {
      active = false;
      historicalReadController.current?.abort();
    };
  }, [loadHistoricalPositions]);

  useEffect(() => {
    invalidateHistoricalLoad();
    invalidatePerformanceLoad();
    setPositionViewMode("current");
    setHistoricalDate("");
    setHistoricalPositions(null);
    setPerformanceDate("");
    setPerformanceResult(null);
  }, [principalId, portfolioId]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => { if (active) void loadPerformance(); });
    return () => {
      active = false;
      performanceReadController.current?.abort();
    };
  }, [loadPerformance]);

  const detailMounted = useRef(false);
  useLayoutEffect(() => {
    detailMounted.current = true;
    return () => { detailMounted.current = false; };
  }, []);

  const historyHeading = useRef<HTMLHeadingElement>(null);
  const historySection = useRef<HTMLElement>(null);
  const moreTransactionsTrigger = useRef<HTMLButtonElement>(null);
  const [repairNotice, setRepairNotice] = useState<{ principalId: string; portfolioId: string; message: string } | null>(null);
  function publishRepairNotice(message: string | null) {
    if (detailMounted.current && loadIdentity.current.principalId === principalId && loadIdentity.current.portfolioId === portfolioId) {
      setRepairNotice(message === null ? null : { principalId, portfolioId, message });
    }
  }
  function handoffHistoryFocus(origin: Element) {
    if (historySection.current?.contains(origin)) handoffOwnedFocus(origin, historyHeading.current);
  }

  const refreshAfterLedgerMutation = useCallback(async () => {
    if (!detailMounted.current || loadIdentity.current.principalId !== principalId || loadIdentity.current.portfolioId !== portfolioId) return;
    await Promise.all([load(), loadHistoricalPositions()]);
    const performanceIdentityIsCurrent =
      performanceLoadIdentity.current.principalId === principalId &&
      performanceLoadIdentity.current.portfolioId === portfolioId &&
      performanceLoadIdentity.current.asOfDate === performanceDate;
    if (detailMounted.current && performanceIdentityIsCurrent) {
      await loadPerformance();
    }
  }, [load, loadHistoricalPositions, loadPerformance, performanceDate, principalId, portfolioId]);

  // One portfolio-level subscription, not one per responsive valuation cell.
  // Only an authenticated, identity-fenced GET refresh follows a peer change.
  useEffect(() => {
    return subscribeManualValuationChanges(principalId, portfolioId, refreshAfterLedgerMutation);
  }, [principalId, portfolioId, refreshAfterLedgerMutation]);

  function showCurrentPositions() {
    invalidateHistoricalLoad();
    setPositionViewMode("current");
  }

  function showHistoricalPositions() {
    invalidateHistoricalLoad();
    setHistoricalPositions(null);
    setPositionViewMode("historical");
  }

  function changeHistoricalDate(value: string) {
    invalidateHistoricalLoad();
    setHistoricalPositions(null);
    setHistoricalDate(value);
  }

  function changePerformanceDate(value: string) {
    invalidatePerformanceLoad();
    setPerformanceResult(null);
    setPerformanceDate(value);
  }

  async function loadMoreTransactions() {
    const currentTransactions = state?.transactions;
    if (!currentTransactions?.ok || !currentTransactions.data.pagination.nextCursor || isLoadingMoreTransactions) {
      return;
    }
    const cursor = currentTransactions.data.pagination.nextCursor;
    const principalAtLoad = principalId;
    const portfolioAtLoad = portfolioId;
    mainReadController.current?.abort();
    const controller = new AbortController();
    mainReadController.current = controller;
    const { state: nextGuard, attempt } = startPortfolioLoad(loadGuard.current, getCurrentAccessToken());
    loadGuard.current = nextGuard;
    handoffOwnedFocus(moreTransactionsTrigger.current, historyHeading.current);
    setIsLoadingMoreTransactions(true);
    setMoreTransactionsError(null);

    const nextTransactions = await listTransactions(
      portfolioId,
      { accessToken: attempt.accessToken, captureAccess, readSignal: controller.signal },
      { cursor },
    );
    if (controller.signal.aborted || !shouldCommitPortfolioLoad(loadGuard.current, attempt) ||
        loadIdentity.current.principalId !== principalAtLoad ||
        loadIdentity.current.portfolioId !== portfolioAtLoad) {
      return;
    }
    setIsLoadingMoreTransactions(false);
    if (!nextTransactions.ok) {
      setMoreTransactionsError(nextTransactions.message);
      return;
    }
    setState((current) => {
      if (!current?.transactions.ok) {
        return current;
      }
      return {
        ...current,
        transactions: {
          ok: true,
          requestId: nextTransactions.requestId,
          data: {
            items: [...current.transactions.data.items, ...nextTransactions.data.items],
            pagination: nextTransactions.data.pagination,
          },
        },
      };
    });
  }

  const portfolio = state?.portfolio.ok ? state.portfolio.data : null;
  const summary = state?.summary.ok ? state.summary.data : null;
  const transactions = state?.transactions.ok ? state.transactions.data.items : [];
  const visiblePositions = positionViewMode === "historical" ? historicalPositions : state?.positions ?? null;

  return (
    <main className="page-shell">
      <Link className="back-link" href="/">
        ← {t("Dashboard")}
      </Link>

      {state === null ? <section className="panel skeleton">{t("Loading portfolio…")}</section> : null}

      {state?.portfolio.ok === false ? (
        <section className="panel warning">
          <h1>{t("Portfolio unavailable")}</h1>
          <p>{m(state.portfolio.message)}</p>
        </section>
      ) : null}

      {portfolio ? (
        <section className="hero compact">
          <p className="eyebrow">{t("Portfolio detail")}</p>
          <h1>{portfolio.name}</h1>
          <p className="summary">
            {t("Review portfolio value, income, positions and money-weighted return. Time-weighted, nominal, real and inflation-adjusted return views are not available yet.")}
          </p>
        </section>
      ) : null}

      {summary && positionViewMode === "current" ? <CapitalSummary summary={summary} /> : null}

      {positionViewMode === "historical" ? (
        <section className="panel" aria-label={t("Historical positions scope")}>
          <p className="eyebrow">{t("Historical positions only")}</p>
          <p className="muted">
            {t("Time Machine reconstructs positions for the selected date. Historical market value, cash and performance are not shown when the required data is unavailable.")}
          </p>
        </section>
      ) : null}

      {state?.summary.ok === false && positionViewMode === "current" && !isExpectedEmptySummary(state, portfolioId) ? (
        <section className="panel warning">
          <h2>{t("Summary not available")}</h2>
          <p>{m(state.summary.message)}</p>
        </section>
      ) : null}

      <PerformanceBlock
        result={performanceResult}
        asOfDate={performanceDate}
        onAsOfDateChange={changePerformanceDate}
      />

      <PositionsBlock
        principalId={principalId}
        result={visiblePositions}
        viewMode={positionViewMode}
        historicalDate={historicalDate}
        accessToken={accessToken}
        captureAccess={captureAccess}
        portfolioId={portfolioId}
        onShowCurrent={showCurrentPositions}
        onShowHistorical={showHistoricalPositions}
        onHistoricalDateChange={changeHistoricalDate}
        onValuationChanged={refreshAfterLedgerMutation}
      />

      {positionViewMode === "current" ? <CashFlowIncomeBlock result={state?.cashFlow ?? null} /> : null}

      <AddTransactionForm
        accessToken={accessToken}
        captureAccess={captureAccess}
        principalId={principalId}
        portfolioId={portfolioId}
        onSaved={refreshAfterLedgerMutation}
      />

      <ImportUploadReviewPanel
        accessToken={accessToken}
        captureAccess={captureAccess}
        principalId={principalId}
        portfolioId={portfolioId}
        onImported={refreshAfterLedgerMutation}
      />

      <section ref={historySection} className="panel">
        <div className="section-heading">
          <div>
            <p className="eyebrow">{t("Transaction history")}</p>
            <h2 ref={historyHeading} tabIndex={-1} data-oi-focus-anchor>{t("Transactions")}</h2>
          </div>
          <button type="button" className="secondary-button" onClick={() => void load(true)}>
            {t("Reload")}
          </button>
        </div>
        {repairNotice?.principalId === principalId && repairNotice.portfolioId === portfolioId ? <p role="status" aria-live="polite">{m(repairNotice.message)}</p> : null}
        {state?.transactions.ok === false ? <p className="warning-text">{m(state.transactions.message)}</p> : null}
        {state?.transactions.ok !== true ? null : transactions.length === 0 ? (
          <p className="muted">{t("No transactions yet. Add the first transaction above.")}</p>
        ) : (
          <div className="table-wrap" role="region" aria-label={t("Transaction history")} tabIndex={0} data-oi-focus-anchor>
            <table>
              <thead>
                <tr>
                  <th>{t("Type")}</th>
                  <th>{t("Ticker")}</th>
                  <th>{t("Trade date")}</th>
                  <th>{t("Amount")}</th>
                  <th>{t("Status")}</th>
                  <th>{t("Actions")}</th>
                </tr>
              </thead>
              <tbody>
                {transactions.map((transaction) => (
                  <tr key={transaction.id}>
                    <td>{label(transaction.transactionType)}</td>
                    <td>{transaction.ticker ?? t("Cash in RUB")}</td>
                    <td>{formatDateForDisplay(transaction.tradeDate, language)}</td>
                    <td>{formatMoney(transaction.grossAmount, language)}</td>
                    <td>{label(transaction.status)}{transaction.revision > 1 ? ` · ${t("Edited")}` : ""}</td>
                    <td>
                      <TransactionRepairControls
                        accessToken={accessToken}
                        captureAccess={captureAccess}
                        portfolioId={portfolioId}
                        transaction={transaction}
                        onMutated={refreshAfterLedgerMutation}
                        onNotice={publishRepairNotice}
                        onFocusHandoff={handoffHistoryFocus}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {state?.transactions.ok && state.transactions.data.pagination.hasMore && state.transactions.data.pagination.nextCursor ? (
          <button
            type="button"
            className="secondary-button"
            ref={moreTransactionsTrigger}
            disabled={isLoadingMoreTransactions}
            onClick={() => void loadMoreTransactions()}
          >
            {t(isLoadingMoreTransactions ? "Loading transactions…" : "Load more transactions")}
          </button>
        ) : null}
        {moreTransactionsError ? <p className="warning-text">{m(moreTransactionsError)}</p> : null}
      </section>
    </main>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="metric-card">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

export function CapitalSummary({ summary }: { summary: PortfolioSummary }) {
  const { t, language } = useLocale();
  return (
    <section className="panel capital-summary" aria-label={t("Current portfolio summary")}>
      <div className="section-heading capital-summary-heading">
        <div>
          <p className="eyebrow">{t("Portfolio capital")}</p>
          <h2>{t("Capital summary")}</h2>
        </div>
        <p className="muted capital-summary-date">{t("As of")} <time dateTime={summary.asOfDate}>{formatDateForDisplay(summary.asOfDate, language)}</time></p>
      </div>
      <p className="muted capital-summary-explainer">
        {t("Total capital is cash plus the remaining acquisition-cost basis of open positions, not a current market valuation.")}
      </p>
      <div className="metric-grid capital-summary-grid" role="group" aria-label={t("Capital components")}>
        <Metric label={t("Total capital (cost basis)")} value={formatMoney(summary.totalValue, language)} />
        <Metric label={t("Cash")} value={formatMoney(summary.cashValue, language)} />
        <Metric label={t("Stocks (cost basis)")} value={formatMoney(summary.stockValue, language)} />
        <Metric label={t("Bonds (cost basis)")} value={formatMoney(summary.bondValue, language)} />
      </div>
      <p className="muted capital-summary-explainer">
        {t("Invested capital is cumulative BUY acquisition outflow, not external contributions. Recorded gross dividends and coupons are before fees and taxes.")}
      </p>
      <div className="metric-grid capital-income-grid" role="group" aria-label={t("Invested capital and recorded gross income")}>
        <Metric label={t("Invested capital")} value={formatMoney(summary.investedCapital, language)} />
        <Metric label={t("Gross dividends recorded")} value={formatMoney(summary.dividendsReceived, language)} />
        <Metric label={t("Gross coupons recorded")} value={formatMoney(summary.couponsReceived, language)} />
      </div>
    </section>
  );
}
