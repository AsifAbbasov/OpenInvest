"use client";
import { formatDateForDisplay, formatQuantityForDisplay, formatSystemTimestampForDisplay } from "@/common/presentation/format";

import Link from "next/link";
import { type FormEvent, useEffect, useRef, useState } from "react";

import {
  getCorporateActionProjection,
  type CorporateActionCalendarEntry,
  type CorporateActionHeatmapBucket,
  type CorporateActionProjection,
} from "@/common/api/openinvest";
import {
  corporateActionEffectiveDateLabel,
  corporateActionHeatmapLevel,
  corporateActionHeatmapMaximum,
  MAX_CORPORATE_ACTION_INSTRUMENTS,
  parseCorporateActionInstrumentInput,
} from "@/features/corporate-actions/corporateActionsModel";

import styles from "./CorporateActionsSlice.module.css";
import { useLocale } from "@/features/locale/LocaleProvider";

type ViewState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "unavailable" }
  | { status: "empty"; projection: CorporateActionProjection }
  | { status: "ready"; projection: CorporateActionProjection }
  | { status: "error"; message: string };

export function CorporateActionsSlice() {
  const { t, m } = useLocale();
  const [instrumentInput, setInstrumentInput] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [state, setState] = useState<ViewState>({ status: "idle" });
  const abortRef = useRef<AbortController | null>(null);
  const requestGenerationRef = useRef(0);

  useEffect(() => {
    abortRef.current?.abort();
    requestGenerationRef.current += 1;
    setState({ status: "idle" });
  }, [instrumentInput, from, to]);

  useEffect(() => {
    return () => {
      requestGenerationRef.current += 1;
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const instrumentIds = parseCorporateActionInstrumentInput(instrumentInput);
    if (instrumentIds.length === 0 || from === "" || to === "") {
      setState({ status: "error", message: "Enter at least one instrument and both dates." });
      return;
    }
    if (instrumentIds.length > MAX_CORPORATE_ACTION_INSTRUMENTS) {
      setState({ status: "error", message: `Use at most ${MAX_CORPORATE_ACTION_INSTRUMENTS} instruments per request.` });
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const requestGeneration = requestGenerationRef.current + 1;
    requestGenerationRef.current = requestGeneration;
    setState({ status: "loading" });

    const result = await getCorporateActionProjection({ instrumentIds, from, to, signal: controller.signal });
    if (controller.signal.aborted || requestGenerationRef.current !== requestGeneration) {
      return;
    }
    if (!result.ok) {
      if (result.status === 503) {
        setState({ status: "unavailable" });
        return;
      }
      setState({ status: "error", message: result.message });
      return;
    }
    if (result.data.calendar.length === 0 && result.data.heatmap.length === 0) {
      setState({ status: "empty", projection: result.data });
      return;
    }
    setState({ status: "ready", projection: result.data });
  }

  return (
    <main className="page-shell">
      <section className="hero compact">
        <p className="eyebrow">{t("Corporate actions")}</p>
        <h1>{t("Dividend and coupon calendar with an event activity heatmap.")}</h1>
        <p className="summary">
          {t("If corporate-action data is unavailable, OpenInvest says so instead of showing an empty calendar. Dates and amounts are shown only when supplied by the data source.")}
        </p>
        <Link href="/" className="back-link">{t("Back to portfolios")}</Link>
      </section>

      <section className="panel">
        <form className={styles.form} onSubmit={handleSubmit}>
          <label>
            {t("Instruments")}
            <input
              value={instrumentInput}
              placeholder="SBER, GAZP"
              onChange={(event) => setInstrumentInput(event.target.value)}
              aria-describedby="corporate-actions-instruments-hint"
            />
          </label>
          <label>
            {t("From")}
            <input type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
          </label>
          <label>
            {t("To")}
            <input type="date" value={to} onChange={(event) => setTo(event.target.value)} />
          </label>
          <button type="submit" disabled={state.status === "loading"}>
            {t(state.status === "loading" ? "Loading..." : "Load calendar")}
          </button>
        </form>
        <p id="corporate-actions-instruments-hint" className={styles.instrumentHint}>{t("Enter one or more instrument identifiers, separated by commas or spaces.")}</p>

        <div className={styles.status} aria-live="polite">
          {state.status === "idle" ? <p className="muted">{t("Choose an instrument set and date window.")}</p> : null}
          {state.status === "loading" ? <p className="skeleton">{t("Loading corporate actions...")}</p> : null}
          {state.status === "unavailable" ? (
            <div role="status" className="asset-state">
              <strong>{t("Corporate actions source unavailable.")}</strong>
              <p className="muted">
                {t("Corporate-action data is temporarily unavailable. No events are shown until a data source responds.")}
              </p>
            </div>
          ) : null}
          {state.status === "error" ? <p role="alert" className="form-status">{m(state.message)}</p> : null}
          {state.status === "empty" ? (
            <div className="asset-state">
              <strong>{t("No dated events found for this selection.")}</strong>
              <p className="muted">{t("The data source responded successfully and returned no events.")}</p>
            </div>
          ) : null}
        </div>
      </section>

      {state.status === "ready" ? <CorporateActionProjectionView projection={state.projection} /> : null}
    </main>
  );
}

export function CorporateActionProjectionView({ projection }: { projection: CorporateActionProjection }) {
  const { t } = useLocale();
  return (
    <section className={styles.projectionGrid} aria-label={t("Corporate action results")}>
      <CorporateActionCalendar entries={projection.calendar} />
      <CorporateActionHeatmap buckets={projection.heatmap} />
    </section>
  );
}

function CorporateActionCalendar({ entries }: { entries: CorporateActionCalendarEntry[] }) {
  const { t, label, language } = useLocale();
  return (
    <section className="panel">
      <div className="section-heading">
        <div>
          <p className="eyebrow">{t("Calendar")}</p>
          <h2>{t("Current dated events")}</h2>
        </div>
      </div>
      <ul className={styles.calendarList}>
        {entries.map((entry) => (
          <li className={styles.calendarItem} key={entry.event.eventId}>
            <div className={styles.calendarHeading}>
              <div>
                <strong>{formatDateForDisplay(entry.effectiveDate, language)}</strong>
                <span className="muted"> · {label(corporateActionEffectiveDateLabel(entry.event, entry.effectiveDate))}</span>
              </div>
              <span className="status-pill">{label(entry.event.status)}</span>
            </div>
            <div>
              <strong>{entry.event.instrumentId}</strong> · {label(entry.event.kind)}
            </div>
            <p className={styles.eventMeta}>
              <span>{t("Record:")} {entry.event.recordDate ? formatDateForDisplay(entry.event.recordDate, language) : t("Unknown")}</span>
              <span>{t("Payment:")} {entry.event.paymentDate ? formatDateForDisplay(entry.event.paymentDate, language) : t("Unknown")}</span>
              <span>
                {t("Amount:")} {entry.event.amountPerUnit
                  ? `${formatQuantityForDisplay(entry.event.amountPerUnit.amount, language)} ${entry.event.amountPerUnit.currency}`
                  : t("Unknown")}
              </span>
              <span>{t("Source:")} {entry.event.provenance.provider}</span>
              <span>{t("Data as of:")} {formatSystemTimestampForDisplay(entry.event.asOf, language)}</span>
              <span>{t("Updated:")} {formatSystemTimestampForDisplay(entry.event.retrievedAt, language)}</span>
            </p>
            <small className="muted">{t("Announced events are not guaranteed income.")}</small>
          </li>
        ))}
      </ul>
    </section>
  );
}

function CorporateActionHeatmap({ buckets }: { buckets: CorporateActionHeatmapBucket[] }) {
  const { t, language } = useLocale();
  const maximum = corporateActionHeatmapMaximum(buckets);
  return (
    <section className="panel">
      <div className="section-heading">
        <div>
          <p className="eyebrow">{t("Heatmap")}</p>
          <h2>{t("Event density")}</h2>
        </div>
      </div>
      <p className="muted">{t("Shows event counts only; it does not estimate income, yield, tax or currency effects.")}</p>
      <div className={styles.legend} aria-label={t("Lifecycle dimensions")}>
        <span className="status-pill">{t("ANNOUNCED")}</span>
        <span className="status-pill">{t("CONFIRMED")}</span>
        <span className="status-pill">{t("PAID")}</span>
        <span className="status-pill">{t("CANCELLED")}</span>
      </div>
      <div role="region" aria-label={t("Corporate action heatmap table")} tabIndex={0}>
        <table className={styles.heatmapTable}>
          <thead>
            <tr>
              <th>{t("Date")}</th>
              <th>{t("Total")}</th>
              <th>{t("Div")}</th>
              <th>{t("Cpn")}</th>
              <th>{t("Ann")}</th>
              <th>{t("Conf")}</th>
              <th>{t("Paid")}</th>
              <th>{t("Can")}</th>
            </tr>
          </thead>
          <tbody>
            {buckets.map((bucket) => {
              const level = corporateActionHeatmapLevel(bucket.totalCount, maximum);
              return (
                <tr key={bucket.date}>
                  <td>{formatDateForDisplay(bucket.date, language)}</td>
                  <td>
                    <span className={`${styles.densityCell} ${styles[`level${level}`]}`} data-density-level={level}>
                      {bucket.totalCount}
                    </span>
                  </td>
                  <td>{bucket.dividendCount}</td>
                  <td>{bucket.couponCount}</td>
                  <td>{bucket.announcedCount}</td>
                  <td>{bucket.confirmedCount}</td>
                  <td>{bucket.paidCount}</td>
                  <td>{bucket.cancelledCount}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
