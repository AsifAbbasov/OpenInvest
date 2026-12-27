"use client";
import { useLocale, importReasonLabel } from "@/features/locale/LocaleProvider";

import type { AuthenticatedRequest } from "@/common/api/openinvest";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { handoffOwnedFocus } from "@/common/presentation/focus-handoff";

import {
  appendReviewedPortfolioImport,
  reviewPortfolioImport,
  type ApiResult,
  type ImportAppendResult,
  type ImportReviewResult,
  type ImportRowReview,
} from "@/common/api/openinvest";
import {
  clearBrowserIdempotencyIntent,
  emptyIdempotencyIntent,
  idempotencyIntentForBrowser,
  principalScopedIdempotencyScope,
} from "@/common/api/idempotency";
import { formatMoney, formatDateForDisplay } from "@/common/presentation/format";
import { unicodeTextValidationError } from "@/common/presentation/unicode";
import {
  shouldCommitImportAppend,
  shouldCommitImportReview,
  startImportAppend,
  startImportReview,
  synchronizeImportScope,
  type ImportOperationGuardState,
} from "@/features/portfolio/importOperationGuard";

type ImportUploadReviewPanelProps = {
  accessToken: string;
  captureAccess?: AuthenticatedRequest["captureAccess"];
  principalId: string;
  portfolioId: string;
  onImported: () => void;
};

const maxCsvPayloadBytes = 2 * 1024 * 1024;
const idempotencyConflictMessage = "Idempotency-Key is already bound to another request";

export function ImportUploadReviewPanel({ accessToken, captureAccess, principalId, portfolioId, onImported }: ImportUploadReviewPanelProps) {
  const { t, m, label, language } = useLocale();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const importSection = useRef<HTMLElement>(null);
  const focusHeading = useRef<HTMLHeadingElement>(null);
  const importOperationGuardRef = useRef<ImportOperationGuardState>({ scope: "", reviewGeneration: 0, appendGeneration: 0 });
  const appendIdempotencyIntentRef = useRef(emptyIdempotencyIntent);
  // AuthShell remounts this subtree on a committed session change. A renewed
  // access token in the same session is not a new CSV draft identity.
  const importScope = `${principalId}\u0000${portfolioId}\u0000${captureAccess ? "session" : accessToken}`;
  const retryScope = principalScopedIdempotencyScope(principalId, `import-append:${portfolioId}`);
  const [sourceAccountLabel, setSourceAccountLabel] = useState("Manual CSV import");
  const [csvPayload, setCsvPayload] = useState("");
  const [reviewedCsvPayload, setReviewedCsvPayload] = useState("");
  const [reviewedSourceAccountLabel, setReviewedSourceAccountLabel] = useState<string | undefined>(undefined);
  const [fileName, setFileName] = useState<string | null>(null);
  const [selectedRows, setSelectedRows] = useState<Set<number>>(new Set());
  const [reviewResult, setReviewResult] = useState<ApiResult<ImportReviewResult> | null>(null);
  const [appendResult, setAppendResult] = useState<ApiResult<ImportAppendResult> | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [isReviewing, setIsReviewing] = useState(false);
  const [isAppending, setIsAppending] = useState(false);
  const reviewLock = useRef<object | null>(null);
  const appendLock = useRef<object | null>(null);

  const review = reviewResult?.ok ? reviewResult.data : null;
  const selectedAppendableRows = review?.rows.filter((row) => row.status === "APPENDABLE" && selectedRows.has(row.rowNumber)) ?? [];

  useLayoutEffect(() => {
    importOperationGuardRef.current = synchronizeImportScope(importOperationGuardRef.current, importScope);
    reviewLock.current = null;
    appendLock.current = null;
    return () => {
      importOperationGuardRef.current = synchronizeImportScope(importOperationGuardRef.current, "");
      reviewLock.current = null;
      appendLock.current = null;
    };
  }, [importScope]);

  useEffect(() => {
    setCsvPayload("");
    setReviewedCsvPayload("");
    setReviewedSourceAccountLabel(undefined);
    setFileName(null);
    setSelectedRows(new Set());
    setReviewResult(null);
    setAppendResult(null);
    setStatus(null);
    setIsReviewing(false);
    setIsAppending(false);
    appendIdempotencyIntentRef.current = emptyIdempotencyIntent;
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }, [importScope]);

  async function loadFile(event: React.ChangeEvent<HTMLInputElement>) {
    if (isAppending || appendLock.current) {
      return;
    }
    const nextOperation = startImportReview(importOperationGuardRef.current, importScope);
    importOperationGuardRef.current = nextOperation.state;
    reviewLock.current = null;
    setCsvPayload("");
    setFileName(null);
    const [file] = Array.from(event.target.files ?? []);
    setStatus(null);
    setReviewResult(null);
    setAppendResult(null);
    setReviewedCsvPayload("");
    setReviewedSourceAccountLabel(undefined);
    setSelectedRows(new Set());
    setIsReviewing(false);
    setIsAppending(false);
    appendIdempotencyIntentRef.current = emptyIdempotencyIntent;

    if (!file) {
      setCsvPayload("");
      setFileName(null);
      return;
    }

    if (file.size > maxCsvPayloadBytes) {
      setCsvPayload("");
      setFileName(null);
      setStatus("CSV file must be 2 MiB or smaller.");
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
      return;
    }

    const payload = await file.text();
    if (!shouldCommitImportReview(importOperationGuardRef.current, nextOperation.attempt)) {
      return;
    }
    setFileName(file.name);
    setCsvPayload(payload);
  }

  async function submitReview(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isAppending || appendLock.current) {
      return;
    }
    if (reviewLock.current || csvPayload.trim() === "") return;
    const normalizedSourceAccountLabel = sourceAccountLabel.trim();
    const sourceLabelProblem = unicodeTextValidationError(normalizedSourceAccountLabel, 120);
    if (sourceLabelProblem === "ILL_FORMED") {
      setStatus("Source account label contains invalid Unicode.");
      return;
    }
    if (sourceLabelProblem === "TOO_LONG") {
      setStatus("Source account label must be at most 120 Unicode code points.");
      return;
    }
    const nextOperation = startImportReview(importOperationGuardRef.current, importScope);
    importOperationGuardRef.current = nextOperation.state;
    const payloadAtSubmit = csvPayload;
    const sourceAccountLabelAtSubmit = normalizedSourceAccountLabel || undefined;
    const lock = {};
    reviewLock.current = lock;
    handoffOwnedFocus(event.currentTarget, focusHeading.current);
    setIsReviewing(true);
    try {
      setStatus(null);
      setAppendResult(null);
      setReviewedCsvPayload("");
      setReviewedSourceAccountLabel(undefined);
      setSelectedRows(new Set());
      setIsAppending(false);
      appendIdempotencyIntentRef.current = emptyIdempotencyIntent;

      const result = await reviewPortfolioImport(portfolioId, {
        sourceAccountLabel: sourceAccountLabelAtSubmit,
        csvPayload: payloadAtSubmit,
      }, { accessToken, captureAccess });

      if (!shouldCommitImportReview(importOperationGuardRef.current, nextOperation.attempt)) {
        return;
      }
      setReviewResult(result);
      if (!result.ok) {
        setStatus(result.message);
        return;
      }
      setReviewedCsvPayload(payloadAtSubmit);
      setReviewedSourceAccountLabel(sourceAccountLabelAtSubmit);
      setStatus("Review complete. Select only the rows you want to import.");
    } finally {
      if (reviewLock.current === lock) {
        reviewLock.current = null;
        setIsReviewing(false);
      }
    }
  }

  async function submitAppend() {
    if (appendLock.current || reviewLock.current || !review || selectedAppendableRows.length === 0) {
      return;
    }
    if (csvPayload !== reviewedCsvPayload) {
      const nextOperation = startImportReview(importOperationGuardRef.current, importScope);
      importOperationGuardRef.current = nextOperation.state;
      setStatus("CSV changed after review. Review it again before importing.");
      setReviewResult(null);
      setReviewedCsvPayload("");
      setReviewedSourceAccountLabel(undefined);
      setSelectedRows(new Set());
      setIsReviewing(false);
      setIsAppending(false);
      appendIdempotencyIntentRef.current = emptyIdempotencyIntent;
      return;
    }
    const nextOperation = startImportAppend(importOperationGuardRef.current, importScope);
    importOperationGuardRef.current = nextOperation.state;
    const lock = {};
    appendLock.current = lock;
    handoffOwnedFocus(importSection.current, focusHeading.current);
    setIsAppending(true);
    try {
      setStatus(null);
      const appendPayload = {
        sourceAccountLabel: reviewedSourceAccountLabel,
        sourceFileHash: review.sourceFileHash,
        reviewToken: review.reviewToken,
        csvPayload: reviewedCsvPayload,
        decisions: selectedAppendableRows.map((row) => ({
          rowNumber: row.rowNumber,
          rowHash: row.rowHash,
          action: "APPROVE" as const,
        })),
      };
      const intent = JSON.stringify(appendPayload);
      const nextIntent = await idempotencyIntentForBrowser(
        appendIdempotencyIntentRef.current,
        intent,
        retryScope,
      );

      if (!shouldCommitImportAppend(importOperationGuardRef.current, nextOperation.attempt)) return;
      appendIdempotencyIntentRef.current = nextIntent;
      const result = await appendReviewedPortfolioImport(portfolioId, appendPayload, {
        accessToken,
        captureAccess,
        idempotencyKey: appendIdempotencyIntentRef.current.key ?? undefined,
      });

      if (!shouldCommitImportAppend(importOperationGuardRef.current, nextOperation.attempt)) {
        return;
      }
      setAppendResult(result);
      if (!result.ok) {
        if (result.status === 409 && result.message === idempotencyConflictMessage) {
          await clearBrowserIdempotencyIntent(retryScope);
          if (!shouldCommitImportAppend(importOperationGuardRef.current, nextOperation.attempt)) return;
          appendIdempotencyIntentRef.current = emptyIdempotencyIntent;
          setStatus("This request could not be retried safely. Please submit it again.");
          return;
        }
        setStatus(result.completion === "UNKNOWN" ? "Import outcome unknown. Check history before retrying. " + result.message : result.message);
        return;
      }

      await clearBrowserIdempotencyIntent(retryScope);
      if (!shouldCommitImportAppend(importOperationGuardRef.current, nextOperation.attempt)) return;
      setCsvPayload("");
      setReviewedCsvPayload("");
      setReviewedSourceAccountLabel(undefined);
      appendIdempotencyIntentRef.current = emptyIdempotencyIntent;
      setFileName(null);
      setReviewResult(null);
      setSelectedRows(new Set());
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
      setStatus("Approved rows imported. The selected CSV is no longer kept in this browser session.");
      await onImported();
    } finally {
      if (appendLock.current === lock) {
        appendLock.current = null;
        setIsAppending(false);
      }
    }
  }

  function toggleRow(row: ImportRowReview) {
    if (appendLock.current || isAppending || row.status !== "APPENDABLE") {
      return;
    }
    setSelectedRows((currentRows) => {
      const nextRows = new Set(currentRows);
      if (nextRows.has(row.rowNumber)) {
        nextRows.delete(row.rowNumber);
      } else {
        nextRows.add(row.rowNumber);
      }
      return nextRows;
    });
  }

  return (
    <section ref={importSection} className="panel">
      <div className="section-heading">
        <div>
          <p className="eyebrow">{t("Broker CSV import")}</p>
          <h2 ref={focusHeading} tabIndex={-1} data-oi-focus-anchor>{t("Review before import")}</h2>
          <p className="muted">
            {t("The selected CSV is used only for this review. OpenInvest checks for duplicates and conflicts, and nothing is imported until you approve rows.")}
          </p>
        </div>
      </div>

      <form className="form-grid compact-form" onSubmit={submitReview}>
        <label>
          {t("Source account label")}
          <input
            value={sourceAccountLabel}
            onChange={(event) => {
              if (appendLock.current) return;
              reviewLock.current = null;
              const nextOperation = startImportReview(importOperationGuardRef.current, importScope);
              importOperationGuardRef.current = nextOperation.state;
              setSourceAccountLabel(event.target.value);
              setReviewResult(null);
              setAppendResult(null);
              setReviewedCsvPayload("");
              setReviewedSourceAccountLabel(undefined);
              setSelectedRows(new Set());
              setIsReviewing(false);
              setIsAppending(false);
              appendIdempotencyIntentRef.current = emptyIdempotencyIntent;
            }}
            disabled={isAppending}
          />
        </label>
        <label>
          {t("CSV file")}
          <input ref={fileInputRef} accept=".csv,text/csv" required type="file" onChange={loadFile} disabled={isAppending} />
        </label>
        <button type="submit" disabled={isReviewing || isAppending || csvPayload.trim() === ""}>
          {isReviewing ? t("Reviewing…") : t("Review CSV")}
        </button>
        <p className="form-status">
          {fileName ? `${fileName} ${t("ready for review.")}` : t("The selected CSV is used for review and is not saved by OpenInvest.")}
        </p>
      </form>

      {status ? <p className="form-status">{m(status)}</p> : null}

      {reviewResult?.ok === false ? <p className="warning-text">{m(reviewResult.message)}</p> : null}

      {review ? (
        <div className="import-review">
          <div className="metric-grid" aria-label={t("Import review summary")}>
            <ImportMetric label={t("Total rows")} value={String(review.summary.totalRows)} />
            <ImportMetric label={t("Ready to import")} value={String(review.summary.appendableRows)} />
            <ImportMetric label={t("Duplicates")} value={String(review.summary.duplicateRows)} />
            <ImportMetric label={t("Conflicts")} value={String(review.summary.conflictRows)} />
            <ImportMetric label={t("Invalid")} value={String(review.summary.invalidRows)} />
          </div>

          <p className="muted">
            {t("The selected CSV is not retained after review. Nothing is imported until you approve rows.")}
          </p>

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{t("Approve")}</th>
                  <th>{t("Row")}</th>
                  <th>{t("Status")}</th>
                  <th>{t("Type")}</th>
                  <th>{t("Ticker")}</th>
                  <th>{t("Trade date")}</th>
                  <th>{t("Amount")}</th>
                  <th>{t("Reasons")}</th>
                </tr>
              </thead>
              <tbody>
                {review.rows.map((row) => (
                  <tr key={`${row.rowNumber}-${row.rowHash}`}>
                    <td>
                      <input
                        aria-label={`${t("Approve row")} ${row.rowNumber}`}
                        checked={selectedRows.has(row.rowNumber)}
                        disabled={isAppending || row.status !== "APPENDABLE"}
                        type="checkbox"
                        onChange={() => toggleRow(row)}
                      />
                    </td>
                    <td>{row.rowNumber}</td>
                    <td>
                      <span className={`status-pill status-${row.status.toLowerCase()}`}>{row.status === "APPENDABLE" ? t("Ready") : row.status === "DUPLICATE" ? t("Duplicate") : row.status === "CONFLICT" ? t("Needs review") : t("Invalid")}</span>
                    </td>
                    <td>{row.candidate ? label(row.candidate.transactionType) : "—"}</td>
                    <td>{row.candidate?.ticker ?? t("Cash in RUB")}</td>
                    <td>{row.candidate ? formatDateForDisplay(row.candidate.tradeDate, language) : "—"}</td>
                    <td>{row.candidate ? formatMoney(row.candidate.grossAmount, language) : "—"}</td>
                    <td>{row.reasonCodes.length > 0 ? row.reasonCodes.map((code) => importReasonLabel(code, language)).join(", ") : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <button type="button" disabled={isAppending || selectedAppendableRows.length === 0} onClick={submitAppend}>
            {isAppending ? t("Importing…") : language === "ru" ? `${t("Import approved rows")} (${selectedAppendableRows.length})` : `Import ${selectedAppendableRows.length} approved row(s)`}
          </button>
        </div>
      ) : null}

      {appendResult?.ok === false ? <p className="warning-text">{m(appendResult.message)}</p> : null}
      {appendResult?.ok === true ? (
        <div className="success-panel">
          <p className="eyebrow">{t("Import complete")}</p>
          <h3>{language === "ru" ? `Импортировано строк: ${appendResult.data.acceptedRowCount}` : `${appendResult.data.acceptedRowCount} row(s) imported`}</h3>
          <p className="muted">
            {t("Approved rows were added.")}
          </p>
        </div>
      ) : null}
    </section>
  );
}

function ImportMetric({ label, value }: { label: string; value: string }) {
  return (
    <div className="metric-card">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}
