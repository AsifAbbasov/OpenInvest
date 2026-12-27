"use client";
import { useLocale } from "@/features/locale/LocaleProvider";

import type { AuthenticatedRequest } from "@/common/api/openinvest";

import { useRef, useState } from "react";

import {
  correctTransaction,
  reverseTransaction,
  type CorrectTransactionPayload,
  type CreateTransactionPayload,
  type ReverseTransactionPayload,
  type Transaction,
} from "@/common/api/openinvest";
import {
  clearBrowserIdempotencyIntent,
  emptyIdempotencyIntent,
  idempotencyIntentForBrowser,
  principalScopedIdempotencyScope,
} from "@/common/api/idempotency";
import { useAuth } from "@/features/auth/components/AuthShell";

type Props = {
  accessToken: string;
  captureAccess?: AuthenticatedRequest["captureAccess"];
  portfolioId: string;
  transaction: Transaction;
  onMutated: () => Promise<void>;
  onNotice?: (message: string | null) => void;
  onFocusHandoff?: (origin: Element) => void;
};

export function TransactionRepairControls({ accessToken, captureAccess, portfolioId, transaction, onMutated, onNotice, onFocusHandoff }: Props) {
  const { t, m, label } = useLocale();
  const { principalId } = useAuth();
  const correctionIntentRef = useRef(emptyIdempotencyIntent);
  const reversalIntentRef = useRef(emptyIdempotencyIntent);
  const [mode, setMode] = useState<"edit" | "reverse" | null>(null);
  const [quantity, setQuantity] = useState(transaction.quantity ?? "");
  const [unitPrice, setUnitPrice] = useState(transaction.unitPrice?.amount ?? "");
  const [grossAmount, setGrossAmount] = useState(transaction.grossAmount.amount);
  const [tradeDate, setTradeDate] = useState(transaction.tradeDate);
  const [reason, setReason] = useState("");
  const [effectiveDate, setEffectiveDate] = useState(transaction.tradeDate);
  const [busy, setBusy] = useState(false);
  const mutationLock = useRef(false);
  const controlsRef = useRef<HTMLDivElement>(null);
  function handoffRepairFocus() {
    const origin = controlsRef.current;
    if (origin) onFocusHandoff?.(origin);
  }
  const editTriggerRef = useRef<HTMLButtonElement>(null);
  const reverseTriggerRef = useRef<HTMLButtonElement>(null);
  const [message, setMessage] = useState<string | null>(null);

  const correctionRetryScope = principalScopedIdempotencyScope(
    principalId,
    `transaction-correct:${portfolioId}:${transaction.id}`,
  );
  const reversalRetryScope = principalScopedIdempotencyScope(
    principalId,
    `transaction-reverse:${portfolioId}:${transaction.id}`,
  );

  if (transaction.status === "REVERSED") {
    return <span className="muted">{t("Reversed")}</span>;
  }

  function cancelRepair() {
    // The trigger remains mounted and enabled on cancellation. Restore focus
    // before removing the currently focused inline form.
    const trigger = mode === "edit" ? editTriggerRef : reverseTriggerRef;
    trigger.current?.focus();
    setMode(null);
  }

  async function saveCorrection() {
    if (mutationLock.current) return;
    if (reason.trim() === "") {
      setMessage("Reason for correction is required.");
      return;
    }
    mutationLock.current = true;
    handoffRepairFocus();
    onNotice?.(null);
    setBusy(true);
    try {
      setMessage(null);
      const corrected = correctedPayload(transaction, quantity, unitPrice, grossAmount, tradeDate);
      const payload: CorrectTransactionPayload = {
        expectedRevision: transaction.revision,
        reason: reason.trim(),
        corrected,
      };
      correctionIntentRef.current = await idempotencyIntentForBrowser(
        correctionIntentRef.current,
        JSON.stringify(payload),
        correctionRetryScope,
      );
      const result = await correctTransaction(portfolioId, transaction.id, payload, {
        accessToken,
        captureAccess,
        idempotencyKey: correctionIntentRef.current.key ?? undefined,
      });
      if (!result.ok) {
        if (result.status === 409 && result.code === "IDEMPOTENCY_CONFLICT") {
          await clearBrowserIdempotencyIntent(correctionRetryScope);
          correctionIntentRef.current = emptyIdempotencyIntent;
        }
        setMessage(result.completion === "UNKNOWN" ? "Transaction outcome unknown. Check history before retrying. " + result.message : result.message);
        return;
      }
      await clearBrowserIdempotencyIntent(correctionRetryScope);
      correctionIntentRef.current = emptyIdempotencyIntent;
      setMode(null);
      setReason("");
      if (onNotice) onNotice("Changes saved.");
      else setMessage("Changes saved.");
      await onMutated();
    } finally {
      mutationLock.current = false;
      setBusy(false);
    }
  }

  async function saveReversal() {
    if (mutationLock.current) return;
    if (reason.trim() === "" || effectiveDate === "") {
      setMessage("Reason and effective date are required.");
      return;
    }
    mutationLock.current = true;
    handoffRepairFocus();
    onNotice?.(null);
    setBusy(true);
    try {
      setMessage(null);
      const payload: ReverseTransactionPayload = {
        expectedRevision: transaction.revision,
        reason: reason.trim(),
        effectiveDate,
      };
      reversalIntentRef.current = await idempotencyIntentForBrowser(
        reversalIntentRef.current,
        JSON.stringify(payload),
        reversalRetryScope,
      );
      const result = await reverseTransaction(portfolioId, transaction.id, payload, {
        accessToken,
        captureAccess,
        idempotencyKey: reversalIntentRef.current.key ?? undefined,
      });
      if (!result.ok) {
        if (result.status === 409 && result.code === "IDEMPOTENCY_CONFLICT") {
          await clearBrowserIdempotencyIntent(reversalRetryScope);
          reversalIntentRef.current = emptyIdempotencyIntent;
        }
        setMessage(result.completion === "UNKNOWN" ? "Transaction outcome unknown. Check history before retrying. " + result.message : result.message);
        return;
      }
      await clearBrowserIdempotencyIntent(reversalRetryScope);
      reversalIntentRef.current = emptyIdempotencyIntent;
      setMode(null);
      setReason("");
      const notice = `Reversed from ${result.data.effectiveDate}.`;
      if (onNotice) onNotice(notice);
      else setMessage(notice);
      await onMutated();
    } finally {
      mutationLock.current = false;
      setBusy(false);
    }
  }

  return (
    <div ref={controlsRef}>
      <div className="button-row" aria-label={`${t("Actions for")} ${label(transaction.transactionType)} ${transaction.ticker ?? t("Cash")}`}>
        <button ref={editTriggerRef} type="button" className="secondary-button" disabled={busy} onClick={() => { onNotice?.(null); setMessage(null); setMode("edit"); }}>
          {t("Edit")}
        </button>
        <button ref={reverseTriggerRef} type="button" className="secondary-button" disabled={busy} aria-describedby={`reverse-help-${transaction.id}`} onClick={() => { onNotice?.(null); setMessage(null); setMode("reverse"); }}>
          {t("Reverse")}
        </button>
      </div>

      {mode === "edit" ? (
        <fieldset disabled={busy}>
          <legend>{t("Edit transaction")}</legend>
          {transaction.transactionType === "BUY" || transaction.transactionType === "SELL" ? (
            <>
              <label>{t("Quantity")}<input value={quantity} onChange={(event) => setQuantity(event.target.value)} inputMode="decimal" /></label>
              <label>{t("Unit price (RUB)")}<input value={unitPrice} onChange={(event) => setUnitPrice(event.target.value)} inputMode="decimal" /></label>
            </>
          ) : (
            <label>{t("Gross amount (RUB)")}<input value={grossAmount} onChange={(event) => setGrossAmount(event.target.value)} inputMode="decimal" /></label>
          )}
          <label>{t("Trade date")}<input type="date" value={tradeDate} onChange={(event) => setTradeDate(event.target.value)} /></label>
          <label>{t("Reason for correction")}<input value={reason} maxLength={300} required onChange={(event) => setReason(event.target.value)} /></label>
          <div className="button-row">
            <button type="button" className="primary-button" onClick={() => void saveCorrection()}>{busy ? t("Saving…") : t("Save correction")}</button>
            <button type="button" className="secondary-button" onClick={cancelRepair}>{t("Cancel")}</button>
          </div>
        </fieldset>
      ) : null}

      {mode === "reverse" ? (
        <fieldset disabled={busy}>
          <legend>{t("Reverse transaction")}</legend>
          <p id={`reverse-help-${transaction.id}`} className="muted">{t("History is preserved. Reversing creates a separate record that cancels this transaction from the selected date.")}</p>
          <label>{t("Effective date")}<input type="date" value={effectiveDate} onChange={(event) => setEffectiveDate(event.target.value)} /></label>
          <label>{t("Reason for reversal")}<input value={reason} maxLength={300} required onChange={(event) => setReason(event.target.value)} /></label>
          <div className="button-row">
            <button type="button" className="primary-button" onClick={() => void saveReversal()}>{busy ? t("Reversing…") : t("Confirm reversal")}</button>
            <button type="button" className="secondary-button" onClick={cancelRepair}>{t("Cancel")}</button>
          </div>
        </fieldset>
      ) : null}
      {message ? <p className="muted" role="status" aria-live="polite">{m(message)}</p> : null}
    </div>
  );
}

function correctedPayload(
  transaction: Transaction,
  quantity: string,
  unitPrice: string,
  grossAmount: string,
  tradeDate: string,
): CreateTransactionPayload {
  const isTrade = transaction.transactionType === "BUY" || transaction.transactionType === "SELL";
  return {
    transactionType: transaction.transactionType,
    ticker: transaction.ticker,
    quantity: isTrade ? quantity : transaction.quantity,
    unitPrice: isTrade ? { amount: unitPrice, currency: "RUB" } : null,
    grossAmount: isTrade ? undefined : { amount: grossAmount, currency: "RUB" },
    commission: transaction.commission,
    tax: transaction.tax,
    tradeDate,
    settlementDate: transaction.settlementDate,
    note: transaction.note ?? null,
  };
}
