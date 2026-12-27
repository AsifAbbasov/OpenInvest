"use client";

import type { AuthenticatedRequest } from "@/common/api/openinvest";

import { useRef, useState } from "react";
import { handoffOwnedFocus } from "@/common/presentation/focus-handoff";

import { createPortfolio } from "@/common/api/openinvest";
import { useLocale } from "@/features/locale/LocaleProvider";
import {
  clearBrowserIdempotencyIntent,
  emptyIdempotencyIntent,
  idempotencyIntentForBrowser,
  principalScopedIdempotencyScope,
} from "@/common/api/idempotency";
import { unicodeTextValidationError } from "@/common/presentation/unicode";

type CreatePortfolioFormProps = {
  accessToken: string;
  captureAccess?: AuthenticatedRequest["captureAccess"];
  principalId: string;
  isFirstPortfolio?: boolean;
  onCreated: () => void;
};

const idempotencyConflictMessage = "Idempotency-Key is already bound to another request";

export function CreatePortfolioForm({ accessToken, captureAccess, principalId, isFirstPortfolio = true, onCreated }: CreatePortfolioFormProps) {
  const { t, m } = useLocale();
  const idempotencyIntentRef = useRef(emptyIdempotencyIntent);
  const [name, setName] = useState(isFirstPortfolio ? "Long-term RUB portfolio" : "");
  const [status, setStatus] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submissionLock = useRef(false);
  const focusHeading = useRef<HTMLHeadingElement>(null);
  const retryScope = principalScopedIdempotencyScope(principalId, "portfolio-create");

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submissionLock.current) return;
    setStatus(null);
    const normalizedName = name.trim();
    if (normalizedName === "") {
      setStatus("Portfolio name is required.");
      return;
    }
    const nameProblem = unicodeTextValidationError(normalizedName, 100);
    if (nameProblem === "ILL_FORMED") {
      setStatus("Portfolio name contains invalid Unicode.");
      return;
    }
    if (nameProblem === "TOO_LONG") {
      setStatus("Portfolio name must be at most 100 Unicode code points.");
      return;
    }
    submissionLock.current = true;
    handoffOwnedFocus(event.currentTarget, focusHeading.current);
    setIsSubmitting(true);
    try {
      const payload = { name: normalizedName, baseCurrency: "RUB" as const };
      const intent = JSON.stringify(payload);
      idempotencyIntentRef.current = await idempotencyIntentForBrowser(
        idempotencyIntentRef.current,
        intent,
        retryScope,
      );
      const result = await createPortfolio(
        payload,
        { accessToken, captureAccess, idempotencyKey: idempotencyIntentRef.current.key ?? undefined },
      );
      if (!result.ok) {
        if (result.status === 409 && result.message === idempotencyConflictMessage) {
          // After a reload the browser deliberately retries the unresolved technical key without
          // persisting the business payload. A server conflict proves the current payload is a new
          // intent, so the old retry key can now be safely abandoned for this principal only.
          await clearBrowserIdempotencyIntent(retryScope);
          idempotencyIntentRef.current = emptyIdempotencyIntent;
          setStatus("This request could not be retried safely. Please submit it again.");
          return;
        }
        setStatus(result.completion === "UNKNOWN" ? "Portfolio creation outcome unknown. Check the portfolio list before retrying. " + result.message : result.message);
        return;
      }
      await clearBrowserIdempotencyIntent(retryScope);
      idempotencyIntentRef.current = emptyIdempotencyIntent;
      setStatus("Portfolio created. Loading portfolio data…");
      await onCreated();
    } finally {
      submissionLock.current = false;
      setIsSubmitting(false);
    }
  }

  return (
    <form className="panel form-grid" onSubmit={submit}>
      <div>
        <p className="eyebrow">{t(isFirstPortfolio ? "First portfolio" : "Portfolios")}</p>
        <h2 ref={focusHeading} tabIndex={-1} data-oi-focus-anchor>{t("Create a RUB portfolio")}</h2>
        <p className="muted">
          {t("Create a RUB portfolio to record transactions, track positions and review performance.")}
        </p>
      </div>
      <label>
        {t("Portfolio name")}
        <input value={name} required onChange={(event) => setName(event.target.value)} />
      </label>
      <button className="portfolio-create-button" type="submit" disabled={isSubmitting}>
        {t(isSubmitting ? "Creating…" : "Create portfolio")}
      </button>
      {status ? <p className="form-status">{m(status)}</p> : null}
    </form>
  );
}
