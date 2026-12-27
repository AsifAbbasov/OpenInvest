"use client";

import { useRef } from "react";
import type { AuthenticatedRequest } from "@/common/api/openinvest";

import { useLocale } from "@/features/locale/LocaleProvider";
import type { ApiResult, PortfolioPositionsProjection } from "@/common/api/openinvest";
import { formatMoney, formatQuantityForDisplay, formatRatioAsPercent, formatDateForDisplay } from "@/common/presentation/format";
import { AcquisitionBasisAllocation } from "@/features/portfolio/components/AcquisitionBasisAllocation";
import { ManualValuationCell } from "@/features/portfolio/components/ManualValuationCell";
import { ManualValuationAllocation } from "@/features/portfolio/components/ManualValuationAllocation";

type PositionsBlockProps = {
  principalId: string;
  result: ApiResult<PortfolioPositionsProjection> | null;
  viewMode: "current" | "historical";
  historicalDate: string;
  accessToken: string | null;
  captureAccess?: AuthenticatedRequest["captureAccess"];
  portfolioId: string;
  onShowCurrent: () => void;
  onShowHistorical: () => void;
  onHistoricalDateChange: (value: string) => void;
  onValuationChanged: () => Promise<void>;
};

export function PositionsBlock({
  principalId,
  result,
  viewMode,
  historicalDate,
  accessToken,
  captureAccess,
  portfolioId,
  onShowCurrent,
  onShowHistorical,
  onHistoricalDateChange,
  onValuationChanged,
}: PositionsBlockProps) {
  const { t, m, label, language } = useLocale();
  const currentModeButton = useRef<HTMLButtonElement>(null);
  function restoreLegacyFocus(origin: HTMLButtonElement) {
    const target = currentModeButton.current;
    const section = target?.closest("section");
    // Reject stale callbacks (another route, scope or historical view), and
    // never steal focus if the user has already moved to a different control.
    if (!target || !section?.contains(origin) || !target.classList.contains("active")) return;
    const active = document.activeElement;
    if (active === origin || active === document.body) target.focus({ preventScroll: true });
  }
  const historicalSelectionPending = viewMode === "historical" && historicalDate === "";
  const heading = viewMode === "historical" && historicalDate !== "" ? `${t("Portfolio on")} ${formatDateForDisplay(historicalDate, language)}` : t("Positions");

  return (
    <section className="panel" aria-label={t("Portfolio positions")}>
      <div className="section-heading positions-heading">
        <div>
          <p className="eyebrow">{t(viewMode === "historical" ? "Portfolio time machine" : "Cost basis and manual valuation")}</p>
          <h2>{heading}</h2>
        </div>
        {result?.ok ? (
          <div className="positions-meta">
            <span>{t("Total acquisition basis")}</span>
            <strong>{formatMoney(result.data.totalAcquisitionBasis, language)}</strong>
            {result.data.calculation.inputsAsOf ? <small>{t("Inputs through")} {formatDateForDisplay(result.data.calculation.inputsAsOf, language)}</small> : null}
          </div>
        ) : null}
      </div>

      <div className="segmented-control" aria-label={t("Portfolio position date mode")}>
        <button ref={currentModeButton} type="button" className={viewMode === "current" ? "active" : undefined} onClick={onShowCurrent}>
          {t("Current")}
        </button>
        <button type="button" className={viewMode === "historical" ? "active" : undefined} onClick={onShowHistorical}>
          {t("Historical")}
        </button>
      </div>

      {viewMode === "historical" ? (
        <label>
          {t("Historical date")}
          <input
            type="date"
            value={historicalDate}
            onChange={(event) => onHistoricalDateChange(event.target.value)}
            aria-describedby="portfolio-time-machine-status"
          />
        </label>
      ) : null}

      <p id="portfolio-time-machine-status" className="muted">
        {viewMode === "current"
          ? t("Viewing current positions. Manual prices are user-supplied inputs, not live quotes.")
          : historicalDate === ""
            ? t("Choose a historical date to reconstruct your positions.")
            : `${t("Viewing portfolio as of")} ${formatDateForDisplay(historicalDate, language)}. ${t("Manual prices are shown only when their price date matches the selected date.")}`}
      </p>

      <AcquisitionBasisAllocation result={result} viewMode={viewMode} />
      <ManualValuationAllocation result={result} viewMode={viewMode} />

      {result?.ok && viewMode === "current" ? (
        <div className="panel" aria-label={t("Manual valuation coverage")}>
          <p className="eyebrow">{t("Manual valuation coverage")}</p>
          <strong>
            {result.data.valuationSummary.valuedPositions} / {result.data.valuationSummary.totalOpenPositions} {t("positions valued")} · {t(result.data.valuationSummary.status)}
          </strong>
          <p>{t("Cash")}: {formatMoney(result.data.valuationSummary.cashValue, language)}</p>
          <p>
            {t("Current portfolio value")}: {result.data.valuationSummary.currentPortfolioValue
              ? formatMoney(result.data.valuationSummary.currentPortfolioValue, language)
              : t("Unavailable until every open position has a manual valuation")}
          </p>
        </div>
      ) : null}

      {result === null && !historicalSelectionPending ? (
        <p className="muted">
          {viewMode === "historical"
            ? `${t("Loading portfolio as of")} ${formatDateForDisplay(historicalDate, language)}…`
            : t("Loading positions…")}
        </p>
      ) : null}

      {result?.ok === false ? (
        <div className="warning position-warning" role="status">
          <strong>{t("Positions unavailable")}</strong>
          <p>{m(result.message)}</p>
          <p>{t("Unavailable values are left unavailable rather than estimated.")}</p>
        </div>
      ) : null}

      {result?.ok && result.data.items.length === 0 ? (
        <p className="muted">
          {viewMode === "historical" && historicalDate !== ""
            ? `${t("No open stock or bond positions on")} ${formatDateForDisplay(historicalDate, language)}.`
            : t("No open stock or bond positions.")}
        </p>
      ) : null}

      {result?.ok && result.data.items.length > 0 ? (
        <>
          <div className="table-wrap positions-table">
            <table>
              <thead>
                <tr>
                  <th>{t("Asset")}</th>
                  <th>{t("Quantity")}</th>
                  <th>{t("Average acquisition price")}</th>
                  <th>{t("Acquisition basis")}</th>
                  <th>{t("Acquisition-basis weight")}</th>
                  <th>{t("Market valuation")}</th>
                </tr>
              </thead>
              <tbody>
                {result.data.items.map((item) => (
                  <tr key={item.ticker}>
                    <td>
                      <strong>{item.ticker}</strong>
                      <small className="position-asset-type">{label(item.assetType)}</small>
                    </td>
                    <td>{formatQuantityForDisplay(item.quantity, language)}</td>
                    <td>{formatMoney(item.weightedAverageCost, language)}</td>
                    <td>{formatMoney(item.acquisitionBasis, language)}</td>
                    <td>{formatRatioAsPercent(item.acquisitionBasisWeight, language)}</td>
                    <td>
                      {viewMode === "historical" && item.marketValuation.status === "UNAVAILABLE" ? (
                        <span className="market-unavailable">{t("Market valuation unavailable")}</span>
                      ) : (
                        <ManualValuationCell
                          key={JSON.stringify([principalId, portfolioId, item.ticker])}
                          principalId={principalId}
                          accessToken={accessToken}
                          captureAccess={captureAccess}
                          portfolioId={portfolioId}
                          item={item}
                          viewMode={viewMode}
                          onChanged={onValuationChanged}
                          restoreLegacyFocus={restoreLegacyFocus}
                        />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="position-cards" aria-label={t("Portfolio positions mobile view")}>
            {result.data.items.map((item) => (
              <article className="position-card" key={item.ticker}>
                <div className="position-card-title">
                  <strong>{item.ticker}</strong>
                  <span>{label(item.assetType)}</span>
                </div>
                <PositionCardRow label={t("Quantity")} value={formatQuantityForDisplay(item.quantity, language)} />
                <PositionCardRow label={t("Average acquisition price")} value={formatMoney(item.weightedAverageCost, language)} />
                <PositionCardRow label={t("Acquisition basis")} value={formatMoney(item.acquisitionBasis, language)} />
                <PositionCardRow label={t("Acquisition-basis weight")} value={formatRatioAsPercent(item.acquisitionBasisWeight, language)} />
                {viewMode === "historical" && item.marketValuation.status === "UNAVAILABLE" ? (
                  <span className="market-unavailable">{t("Market valuation unavailable")}</span>
                ) : (
                  <ManualValuationCell
                    key={JSON.stringify([principalId, portfolioId, item.ticker])}
                    principalId={principalId}
                    accessToken={accessToken}
                    captureAccess={captureAccess}
                    portfolioId={portfolioId}
                    item={item}
                    viewMode={viewMode}
                    onChanged={onValuationChanged}
                    restoreLegacyFocus={restoreLegacyFocus}
                  />
                )}
              </article>
            ))}
          </div>
        </>
      ) : null}
    </section>
  );
}

function PositionCardRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="position-card-row">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}
