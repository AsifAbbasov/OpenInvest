
import { useLocale } from "@/features/locale/LocaleProvider";
import { formatMoney, formatMonthForDisplay } from "@/common/presentation/format";
import type { ApiResult, PortfolioCashFlowProjection } from "@/common/api/openinvest";

type CashFlowIncomeBlockProps = {
  result: ApiResult<PortfolioCashFlowProjection> | null;
};

export function CashFlowIncomeBlock({ result }: CashFlowIncomeBlockProps) {
  const { t, m, language } = useLocale();
  if (result === null) {
    return (
      <section className="panel" aria-label={t("Cash Flow & Income")}>
        <p className="eyebrow">{t("Cash activity")}</p>
        <h2>{t("Cash Flow & Income")}</h2>
        <p className="muted">{t("Loading cash flow and income…")}</p>
      </section>
    );
  }

  if (!result.ok) {
    return (
      <section className="panel warning" aria-label={t("Cash Flow & Income")}>
        <p className="eyebrow">{t("Cash activity")}</p>
        <h2>{t("Cash Flow & Income unavailable")}</h2>
        <p>{m(result.message)}</p>
      </section>
    );
  }

  const projection = result.data;
  const totals = projection.totals;

  return (
    <section className="panel" aria-label={t("Cash Flow & Income")}>
      <div className="section-heading">
        <div>
          <p className="eyebrow">{t("Cash activity")}</p>
          <h2>{t("Cash Flow & Income")}</h2>
        </div>
        <span className="muted">{t("Recorded activity")}</span>
      </div>
      <p className="muted">
        {t("Recorded RUB cash movements. Gross dividends and coupons are shown before recorded fees and taxes. Net investment income reflects dividend and coupon income after deductions recorded on those entries. Other trade or standalone expenses affect net cash movement. These figures are not portfolio performance, market return or tax advice.")}
      </p>
      <p className="muted">
        {t("With no date filter, all recorded activity is included, including future-dated entries.")}
      </p>

      <div className="metric-grid">
        <CashMetric label={t("Deposits")} value={formatMoney(totals.deposits, language)} />
        <CashMetric label={t("Withdrawals")} value={formatMoney(totals.withdrawals, language)} />
        <CashMetric label={t("BUY outflows")} value={formatMoney(totals.buyOutflows, language)} />
        <CashMetric label={t("SELL inflows")} value={formatMoney(totals.sellInflows, language)} />
        <CashMetric label={t("Gross dividends")} value={formatMoney(totals.dividendsGross, language)} />
        <CashMetric label={t("Gross coupons")} value={formatMoney(totals.couponsGross, language)} />
        <CashMetric label={t("Fees")} value={formatMoney(totals.fees, language)} />
        <CashMetric label={t("Taxes")} value={formatMoney(totals.taxes, language)} />
        <CashMetric label={t("Net external flow")} value={formatMoney(totals.netExternalFlow, language)} />
        <CashMetric label={t("Net investment income")} value={formatMoney(totals.netInvestmentIncome, language)} />
        <CashMetric label={t("Net cash movement")} value={formatMoney(totals.netCashFlow, language)} />
      </div>

      {projection.periods.length === 0 ? (
        <p className="muted">{t("No recorded cash flows in this range.")}</p>
      ) : (
        <div className="table-wrap cash-flow-table">
          <table>
            <thead>
              <tr>
                <th>{t("Month")}</th>
                <th>{t("Deposits")}</th>
                <th>{t("Withdrawals")}</th>
                <th>{t("BUY outflows")}</th>
                <th>{t("SELL inflows")}</th>
                <th>{t("Gross dividends")}</th>
                <th>{t("Gross coupons")}</th>
                <th>{t("Fees")}</th>
                <th>{t("Taxes")}</th>
                <th>{t("Net cash")}</th>
              </tr>
            </thead>
            <tbody>
              {projection.periods.map((period) => (
                <tr key={period.month}>
                  <td>{formatMonthForDisplay(period.month, language)}</td>
                  <td>{formatMoney(period.totals.deposits, language)}</td>
                  <td>{formatMoney(period.totals.withdrawals, language)}</td>
                  <td>{formatMoney(period.totals.buyOutflows, language)}</td>
                  <td>{formatMoney(period.totals.sellInflows, language)}</td>
                  <td>{formatMoney(period.totals.dividendsGross, language)}</td>
                  <td>{formatMoney(period.totals.couponsGross, language)}</td>
                  <td>{formatMoney(period.totals.fees, language)}</td>
                  <td>{formatMoney(period.totals.taxes, language)}</td>
                  <td>{formatMoney(period.totals.netCashFlow, language)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function CashMetric({ label, value }: { label: string; value: string }) {
  return (
    <div className="metric-card">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}
