"use client";
import { formatMoney, formatExactRatioAsPercent, formatDateForDisplay } from "@/common/presentation/format";
import { useLocale } from "@/features/locale/LocaleProvider";

import type { ApiResult, PortfolioReturnProjection, PortfolioReturnUnavailableReason } from "@/common/api/openinvest";

type PerformanceBlockProps = {
  result: ApiResult<PortfolioReturnProjection> | null;
  asOfDate: string;
  onAsOfDateChange: (value: string) => void;
};

const unavailableReasonText: Record<PortfolioReturnUnavailableReason, string> = {
  INCOMPLETE_VALUATION: "Add a manual valuation for every open position on this date.",
  NO_EXTERNAL_CONTRIBUTIONS: "No qualifying external cash flows are available for this date range.",
  INSUFFICIENT_DATE_SPAN: "The available cash flows do not cover more than one date.",
  NO_SIGN_CHANGE: "The cash flows do not produce a valid XIRR for this period.",
  NON_POSITIVE_TERMINAL_VALUE: "The portfolio value on this date must be positive to calculate XIRR.",
  AMBIGUOUS_MULTIPLE_ROOTS: "More than one valid XIRR is possible for these cash flows, so no single return is shown.",
  NUMERICAL_SOLUTION_FAILED: "A single reliable XIRR could not be calculated for these cash flows.",
};

export function PerformanceBlock({ result, asOfDate, onAsOfDateChange }: PerformanceBlockProps) {
  const { t, m, language } = useLocale();
  return (
    <section className="panel" aria-label={t("Money-weighted return")}>
      <div className="section-heading">
        <div>
          <p className="eyebrow">{t("Performance")}</p>
          <h2>{t("Money-weighted return (XIRR)")}</h2>
        </div>
        <label>
          {t("Date")}
          <input
            aria-label={t("XIRR date")}
            type="date"
            lang={language}
            value={asOfDate}
            onChange={(event) => onAsOfDateChange(event.target.value)}
          />
          <small className="muted">
            {asOfDate ? `${t("Selected date:")} ${formatDateForDisplay(asOfDate, language)}` : t("Calendar format follows your browser.")}
          </small>
        </label>
      </div>

      {asOfDate === "" ? (
        <p className="muted">{t("Choose a date to calculate money-weighted return.")}</p>
      ) : null}

      {asOfDate !== "" && result === null ? <p className="muted">{t("Loading return…")}</p> : null}

      {result?.ok === false ? (
        <div className="warning-text">
          <strong>{t("Return unavailable.")}</strong> {m(result.message)}
        </div>
      ) : null}

      {result?.ok && result.data.status === "AVAILABLE" ? (
        <div>
          <p className="metric-label">{t("Annual XIRR")}</p>
          <p className="metric-value">{formatExactRatioAsPercent(result.data.xirr, language)}</p>
          <p className="muted">
            {t("ACT/365 · based on deposits, withdrawals and the portfolio value on the selected date.")}
          </p>
          <p className="muted">
            {t("Terminal value:")} {formatMoney(result.data.terminalPortfolioValue, language)} {t("for date")} {formatDateForDisplay(result.data.asOfDate, language)}{t(". Open positions require explicit manual valuation for that exact date.")}
          </p>
        </div>
      ) : null}

      {result?.ok && result.data.status === "UNAVAILABLE" ? (
        <div className="warning-text">
          <strong>{t("XIRR unavailable.")}</strong> {m(unavailableReasonText[result.data.reason])}
          <div className="muted">{t("ACT/365 · as of")} {formatDateForDisplay(result.data.asOfDate, language)}</div>
        </div>
      ) : null}
    </section>
  );
}
