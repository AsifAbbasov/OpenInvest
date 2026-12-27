"use client";

import type { AuthenticatedRequest } from "@/common/api/openinvest";

import { useLayoutEffect, useRef, useState } from "react";
import { handoffOwnedFocus } from "@/common/presentation/focus-handoff";

import { appendTransaction, type CreateTransactionPayload, type TransactionType } from "@/common/api/openinvest";
import {
  clearBrowserIdempotencyIntent,
  emptyIdempotencyIntent,
  idempotencyIntentForBrowser,
  principalScopedIdempotencyScope,
} from "@/common/api/idempotency";
import { unicodeTextValidationError } from "@/common/presentation/unicode";
import { useLocale } from "@/features/locale/LocaleProvider";

type AddTransactionFormProps = {
  accessToken: string;
  captureAccess?: AuthenticatedRequest["captureAccess"];
  principalId: string;
  portfolioId: string;
  onSaved: () => void;
};

const transactionTypes: TransactionType[] = ["BUY", "SELL", "DIVIDEND", "COUPON", "FEE", "TAX", "DEPOSIT", "WITHDRAWAL"];
const idempotencyConflictMessage = "Idempotency-Key is already bound to another request";
type TransactionNotice = { kind: "success" | "error" | "unknown"; message: string };

export function AddTransactionForm({ accessToken, captureAccess, principalId, portfolioId, onSaved }: AddTransactionFormProps) {
  const { t, m } = useLocale();
  const idempotencyIntentRef = useRef(emptyIdempotencyIntent);
  const [transactionType, setTransactionType] = useState<TransactionType>("BUY");
  const [ticker, setTicker] = useState("");
  const [quantity, setQuantity] = useState("");
  const [unitPrice, setUnitPrice] = useState("");
  const [grossAmount, setGrossAmount] = useState("");
  const [commission, setCommission] = useState("");
  const [tax, setTax] = useState("");
  const [tradeDate, setTradeDate] = useState("");
  const [settlementDate, setSettlementDate] = useState("");
  const [note, setNote] = useState("");
  const [status, setStatus] = useState<TransactionNotice | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submissionLock = useRef(false);
  // A confirmed intent stays closed until an explicit new-operation action.
  // The ref also fences synthetic/queued submit events before React rerenders.
  const completedIntent = useRef(false);
  const completed = status?.kind === "success";
  const focusHeading = useRef<HTMLHeadingElement>(null);
  const nextButton = useRef<HTMLButtonElement>(null);
  const typeField = useRef<HTMLSelectElement>(null);
  const nextIntentFocus = useRef(false);
  useLayoutEffect(() => {
    if (isSubmitting) return;
    if (completed) handoffOwnedFocus(focusHeading.current, nextButton.current);
    else if (nextIntentFocus.current) {
      nextIntentFocus.current = false;
      handoffOwnedFocus(focusHeading.current, typeField.current);
    }
  }, [completed, isSubmitting]);

  const isTrade = transactionType === "BUY" || transactionType === "SELL";
  const isAssetIncome = transactionType === "DIVIDEND" || transactionType === "COUPON";
  const isExpense = transactionType === "FEE" || transactionType === "TAX";
  const isCashFlow = transactionType === "DEPOSIT" || transactionType === "WITHDRAWAL";
  const retryScope = principalScopedIdempotencyScope(principalId, `transaction-append:${portfolioId}`);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submissionLock.current || completedIntent.current) return;
    setStatus(null);
    const normalizedNote = note.trim();
    const noteProblem = unicodeTextValidationError(normalizedNote, 500);
    if (noteProblem === "ILL_FORMED") {
      setStatus({ kind: "error", message: "Transaction note contains invalid Unicode." });
      return;
    }
    if (noteProblem === "TOO_LONG") {
      setStatus({ kind: "error", message: "Transaction note must be at most 500 Unicode code points." });
      return;
    }
    submissionLock.current = true;
    handoffOwnedFocus(event.currentTarget, focusHeading.current);
    setIsSubmitting(true);
    try {
      const payload = buildPayload(normalizedNote);
      const intent = JSON.stringify(payload);
      idempotencyIntentRef.current = await idempotencyIntentForBrowser(
        idempotencyIntentRef.current,
        intent,
        retryScope,
      );
      const result = await appendTransaction(portfolioId, payload, {
        accessToken,
        captureAccess,
        idempotencyKey: idempotencyIntentRef.current.key ?? undefined,
      });

      if (!result.ok) {
        if (result.status === 409 && result.message === idempotencyConflictMessage) {
          await clearBrowserIdempotencyIntent(retryScope);
          idempotencyIntentRef.current = emptyIdempotencyIntent;
          setStatus({ kind: "error", message: "This request could not be retried safely. Please submit it again." });
          return;
        }
        setStatus(result.completion === "UNKNOWN"
          ? { kind: "unknown", message: "Transaction outcome unknown. Check portfolio history before retrying. The original retry key is retained." }
          : { kind: "error", message: result.message });
        return;
      }
      // Close the completed intent before any asynchronous cleanup or reload.
      completedIntent.current = true;
      setTicker("");
      setQuantity("");
      setUnitPrice("");
      setGrossAmount("");
      setCommission("");
      setTax("");
      setTradeDate("");
      setSettlementDate("");
      setNote("");
      await clearBrowserIdempotencyIntent(retryScope);
      idempotencyIntentRef.current = emptyIdempotencyIntent;
      try {
        await onSaved();
        setStatus({ kind: "success", message: "Transaction saved." });
      } catch {
        // A projection reload failure cannot invalidate a confirmed write.
        setStatus({ kind: "success", message: "Transaction saved. Reload the portfolio to check the updated history." });
      }
    } finally {
      submissionLock.current = false;
      setIsSubmitting(false);
    }
  }

  function startNextTransaction() {
    if (submissionLock.current || !completedIntent.current) return;
    nextIntentFocus.current = handoffOwnedFocus(nextButton.current, focusHeading.current);
    completedIntent.current = false;
    setStatus(null);
  }

  function buildPayload(normalizedNote: string): CreateTransactionPayload {
    const assetTicker = isTrade || isAssetIncome ? ticker.trim().toUpperCase() : null;
    return {
      transactionType,
      ticker: assetTicker,
      quantity: isTrade ? quantity : isAssetIncome && quantity.trim() !== "" ? quantity : null,
      unitPrice: isTrade ? { amount: unitPrice, currency: "RUB" } : null,
      grossAmount: isTrade ? null : { amount: grossAmount, currency: "RUB" },
      commission: { amount: isExpense || isCashFlow ? "0.00000000" : commission, currency: "RUB" },
      tax: { amount: isExpense || isCashFlow ? "0.00000000" : tax, currency: "RUB" },
      tradeDate,
      settlementDate: settlementDate.trim() === "" ? null : settlementDate,
      note: normalizedNote === "" ? null : normalizedNote,
    };
  }

  return (
    <form className="panel form-grid" onSubmit={submit}>
      <div>
        <p className="eyebrow">{t("Portfolio activity")}</p>
        <h2 ref={focusHeading} tabIndex={-1} data-oi-focus-anchor>{t("Add transaction")}</h2>
        <p className="muted">
          {t("Add trades, income, expenses, deposits and withdrawals. OpenInvest validates each entry and preserves transaction history when you edit or reverse a transaction. Broker-imported SELL transactions are not available yet.")}
        </p>
      </div>

      {completed ? null : <>
        <label>
          {t("Transaction type")}
          <select ref={typeField} disabled={isSubmitting} value={transactionType} onChange={(event) => setTransactionType(event.target.value as TransactionType)}>
            {transactionTypes.map((type) => (
              <option key={type} value={type}>
                {t(type)}
              </option>
            ))}
          </select>
        </label>

        {isTrade || isAssetIncome ? (
          <label>
            {t("Ticker")}
            <input disabled={isSubmitting} value={ticker} required pattern="[A-Za-z0-9]{1,32}" onChange={(event) => setTicker(event.target.value)} />
          </label>
        ) : null}

        {isTrade || isAssetIncome ? (
          <label>
            {t("Quantity")}
            <input disabled={isSubmitting} value={quantity} required={isTrade} inputMode="decimal" onChange={(event) => setQuantity(event.target.value)} />
          </label>
        ) : null}

        {isTrade ? (
          <label>
            {t("Unit price")}
            <input disabled={isSubmitting} value={unitPrice} required inputMode="decimal" onChange={(event) => setUnitPrice(event.target.value)} />
          </label>
        ) : (
          <label>
            {t("Gross amount")}
            <input disabled={isSubmitting} value={grossAmount} required inputMode="decimal" onChange={(event) => setGrossAmount(event.target.value)} />
          </label>
        )}

        {!isExpense && !isCashFlow ? (
          <>
            <label>
              {t("Commission")}
              <input disabled={isSubmitting} value={commission} required inputMode="decimal" onChange={(event) => setCommission(event.target.value)} />
            </label>

            <label>
              {t("Tax")}
              <input disabled={isSubmitting} value={tax} required inputMode="decimal" onChange={(event) => setTax(event.target.value)} />
            </label>
          </>
        ) : null}

        <label>
          {t("Trade date")}
          <input type="date" disabled={isSubmitting} value={tradeDate} required onChange={(event) => setTradeDate(event.target.value)} />
        </label>

        <label>
          {t("Settlement date")}
          <input type="date" disabled={isSubmitting} value={settlementDate} onChange={(event) => setSettlementDate(event.target.value)} />
        </label>

        <label className="span-2">
          {t("Note")}
          <textarea disabled={isSubmitting} value={note} onChange={(event) => setNote(event.target.value)} />
        </label>

        <button type="submit" disabled={isSubmitting}>
          {t(isSubmitting ? "Saving…" : "Add transaction")}
        </button>
      </>}
      {status ? (
        <p className={`form-status form-status--${status.kind}`} role={status.kind === "error" ? "alert" : "status"}>
          {m(status.message)}
        </p>
      ) : null}
      {completed ? (
        <button ref={nextButton} type="button" disabled={isSubmitting} onClick={startNextTransaction}>
          {t("Add another transaction")}
        </button>
      ) : null}
    </form>
  );
}
