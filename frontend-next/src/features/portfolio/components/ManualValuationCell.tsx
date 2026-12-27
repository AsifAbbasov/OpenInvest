"use client";
import { useLocale } from "@/features/locale/LocaleProvider";

import type { AuthenticatedRequest } from "@/common/api/openinvest";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";

import {
  clearManualValuation,
  getPortfolioPositions,
  getValuationCommandState, getValuationCommandStatus, cancelValuationCommand,
  type ValuationCommandState,
  upsertManualValuation,
  type PortfolioPositionProjection,
} from "@/common/api/openinvest";
import { formatMoney, formatRatioAsPercent, formatDateForDisplay } from "@/common/presentation/format";

import { canonicalValuationPayload, manualValuationCoordinator, manualValuationScope } from "@/features/portfolio/manual-valuation-coordinator";

const serverSnapshot = { busy: false, unknown: false, message: null, detail: undefined } as const;

type ManualValuationCellProps = {
  principalId: string;
  accessToken: string | null;
  captureAccess?: AuthenticatedRequest["captureAccess"];
  portfolioId: string;
  item: PortfolioPositionProjection;
  viewMode: "current" | "historical";
  onChanged: () => Promise<void>;
  restoreLegacyFocus?: (origin: HTMLButtonElement) => void;
};

export function ManualValuationCell({
  principalId,
  accessToken,
  captureAccess,
  portfolioId,
  item,
  viewMode,
  onChanged,
  restoreLegacyFocus,
}: ManualValuationCellProps) {
  const { t, m } = useLocale();
  const [editing, setEditing] = useState(false);
  const [price, setPrice] = useState("");
  const [asOfDate, setAsOfDate] = useState("");
  const mutationGeneration = useRef(0);
  const editFence = useRef<ValuationCommandState | null>(null);
  const acquiringFence=useRef(false);
  const editTrigger = useRef<HTMLButtonElement>(null);
  const pendingLegacyFocus = useRef<{ scope: string; origin: HTMLButtonElement } | null>(null);
  const scope = manualValuationScope(principalId, portfolioId, item.ticker);
  const subscribe = useCallback((listener: () => void) => manualValuationCoordinator.subscribe(scope, listener), [scope]);
  const getSnapshot = useCallback(() => manualValuationCoordinator.snapshot(scope), [scope]);
  const state = useSyncExternalStore(subscribe, getSnapshot, () => serverSnapshot);
  const { busy: isSaving, unknown: outcomeUnknown, message: error } = state;
  const available = item.marketValuation.status === "AVAILABLE";

  // Only the initiating responsive instance may restore focus. Wait until the
  // shared coordinator has released the lock and the persistent trigger is
  // enabled. Never pull focus away from a different control or a new scope.
  useLayoutEffect(() => {
    const pending = pendingLegacyFocus.current;
    if (!pending) return;
    if (pending.scope !== scope || viewMode !== "current") {
      pendingLegacyFocus.current = null;
      return;
    }
    if (isSaving || outcomeUnknown || editing) return;
    pendingLegacyFocus.current = null;
    const trigger = editTrigger.current;
    const active = document.activeElement;
    if (trigger && !trigger.disabled && (active === document.body || active === pending.origin)) {
      trigger.focus({ preventScroll: true });
    }
  }, [scope, viewMode, isSaving, outcomeUnknown, editing]);


  useEffect(() => {
    if (!scope || viewMode !== "current") return;
    const inspect = () => { void manualValuationCoordinator.inspect(scope); };
    inspect();
    window.addEventListener("storage", inspect);
    return () => window.removeEventListener("storage", inspect);
  }, [scope, viewMode]);

  // Projection changes can close the local editor, but cannot cancel or unlock
  // the shared financial command (including an unknown outcome).
  useEffect(() => {
    mutationGeneration.current += 1;
    setEditing(false);
    editFence.current = null;
    if (item.marketValuation.status === "AVAILABLE") {
      setPrice(item.marketValuation.marketPrice.amount);
      setAsOfDate(item.marketValuation.asOf);
    } else {
      setPrice("");
      setAsOfDate("");
    }
    return () => { mutationGeneration.current += 1; };
  }, [item.marketValuation, scope, viewMode]);

  async function beginEdit() {
    const current = manualValuationCoordinator.snapshot(scope);
    if (current.busy || current.unknown || !scope) return;
    if (item.marketValuation.status === "AVAILABLE") {
      setPrice(item.marketValuation.marketPrice.amount);
      setAsOfDate(item.marketValuation.asOf);
    } else {
      setPrice("");
      setAsOfDate("");
    }
    const context = currentContext(); if (!context) return;
    const generation=mutationGeneration.current;
    if(acquiringFence.current)return;acquiringFence.current=true;
    let fence:ValuationCommandState|null;try{fence=await context.readFence();}finally{acquiringFence.current=false;}
    if (!fence || generation!==mutationGeneration.current || !context.isCurrent()) return;
    editFence.current=fence;
    setEditing(true);
  }

  function cancelEdit(origin: HTMLButtonElement) {
    const current = manualValuationCoordinator.snapshot(scope);
    if (current.busy || current.unknown) return;
    restoreLegacyFocus?.(origin);
    setEditing(false);
  }

  // The shared owner, not this responsive UI instance, controls command lifetime.
  // A canonical read can reconcile an unknown state, never replay a write.
  function currentContext() {
    if (!accessToken || !scope || viewMode !== "current") return null;
    const lease = captureAccess?.(accessToken);
    if (captureAccess && !lease) return null;
    const isCurrent = () => !lease || lease.isCurrent();
    const auth = {accessToken, captureAccess};
    const readFence = async () => { if (!isCurrent()) return null; const r=await getValuationCommandState(portfolioId,item.ticker,auth); return r.ok&&isCurrent()?r.data:null; };
    const refresh = async () => { if (isCurrent()) await onChanged(); };
    const receipt = async (j: {commandId:string}) => {if(!isCurrent())return {ok:false as const};const r=await getValuationCommandStatus(portfolioId,item.ticker,j.commandId,auth);return isCurrent()?r:{ok:false as const};};
    return { readFence, refresh, auth, isCurrent, receipt };
  }

  async function save() {
    const context=currentContext(), fence=editFence.current, payload=canonicalValuationPayload(price,asOfDate);
    if(!context||!fence||!payload)return;
    const generation=mutationGeneration.current;
    const outcome=await manualValuationCoordinator.mutate(scope,fence,"PUT",payload,j=>upsertManualValuation(portfolioId,item.ticker,{marketPrice:{amount:payload[0],currency:"RUB"},asOfDate:payload[2]},context.auth,{commandId:j.commandId,fence:j.baseFence}),context.receipt,context.refresh);
    if(mutationGeneration.current !== generation) return;
    if(outcome==="confirmed")setEditing(false);
  }
  async function clear(origin: HTMLButtonElement) {
    const context=currentContext();if(!context)return;const generation=mutationGeneration.current;
    if(acquiringFence.current)return;acquiringFence.current=true;
    let fence:ValuationCommandState|null;try{fence=await context.readFence();}finally{acquiringFence.current=false;}
    if(!fence||!context.isCurrent()||generation!==mutationGeneration.current)return;
    if (document.activeElement === origin) restoreLegacyFocus?.(origin);
    const outcome=await manualValuationCoordinator.mutate(scope,fence,"DELETE",null,j=>clearManualValuation(portfolioId,item.ticker,context.auth,{commandId:j.commandId,fence:j.baseFence}),context.receipt,context.refresh);
    if(mutationGeneration.current !== generation) return;
    if(outcome==="confirmed")setEditing(false);
  }
  async function checkRecorded(origin: HTMLButtonElement, cancel=false) {
    const context=currentContext();if(!context)return;
    // The coordinator disables both receipt controls synchronously. Transfer
    // keyboard focus before that update, to the mode control that also
    // survives a terminal receipt and projection unmount.
    if (document.activeElement === origin) restoreLegacyFocus?.(origin);
    await manualValuationCoordinator.check(scope,async j=>{
      if(!context.isCurrent())return {ok:false};
      const result=cancel?await cancelValuationCommand(portfolioId,item.ticker,j,context.auth):await getValuationCommandStatus(portfolioId,item.ticker,j.commandId,context.auth);
      return context.isCurrent()?result:{ok:false};
    },context.refresh);
  }
  async function resolveLegacy(origin: HTMLButtonElement) {
    const context=currentContext();if(!context)return;
    const wasFocused = document.activeElement === origin;
    if(!window.confirm(t("I checked the current valuation. Historical command outcome remains unknown.")))return;
    const pending = wasFocused ? { scope, origin } : null;
    pendingLegacyFocus.current = pending;
    // The portfolio refresh deliberately clears projections and unmounts both
    // responsive cells. Hand off focus before refreshing, not after remount.
    const handoffFocus = () => {
      if (pending && pendingLegacyFocus.current === pending && context.isCurrent() && restoreLegacyFocus) {
        restoreLegacyFocus(origin);
        pendingLegacyFocus.current = null;
      }
    };
    const outcome = await manualValuationCoordinator.resolveLegacy(scope,async()=>{
      const fence=await context.readFence(); if(!fence?.legacyCutoverId)return {attested:false,canonical:false};
      const read=await getPortfolioPositions(portfolioId,context.auth);
      return {attested:true,canonical:read.ok&&context.isCurrent()};
    },async () => { handoffFocus(); await context.refresh(); });
    if (outcome === "confirmed" || outcome === "matched") {
      handoffFocus();
      if (context.isCurrent()) setEditing(false);
    } else if (pendingLegacyFocus.current === pending) {
      pendingLegacyFocus.current = null;
    }
  }

  const notice = error || outcomeUnknown ? (
    <div>
      <p className="warning-text" role="status">{m(error ?? "Manual valuation outcome unknown. Check the command result before retrying.")}{state.detail ? ` ${m(state.detail)}` : ""}</p>
      {outcomeUnknown ? <button type="button" className="secondary-button" disabled={!accessToken || isSaving} onClick={(event) => void checkRecorded(event.currentTarget)}>{t("Check command result")}</button> : null}
      {outcomeUnknown ? <button type="button" className="secondary-button" disabled={!accessToken || isSaving} onClick={(event) => void checkRecorded(event.currentTarget, true)}>{t("Cancel pending command (does not undo a committed command)")}</button> : null}
      {outcomeUnknown ? <button type="button" className="secondary-button" disabled={!accessToken || isSaving} onClick={(event) => void resolveLegacy(event.currentTarget)}>{t("Resolve legacy marker after cutover")}</button> : null}
    </div>
  ) : null;

  if (viewMode === "historical") {
    return available ? <ValuationReadout item={item} /> : <span className="market-unavailable">{t("Market valuation unavailable")}</span>;
  }

  if (editing) {
    return (
      <div>
        <label>
          {t("Manual price (RUB)")}
          <input
            inputMode="decimal"
            value={price}
            disabled={isSaving || outcomeUnknown}
            onChange={(event) => setPrice(event.target.value)}
            placeholder="318.50000000"
          />
        </label>
        <label>
          {t("Price date")}
          <input type="date" disabled={isSaving || outcomeUnknown} value={asOfDate} onChange={(event) => setAsOfDate(event.target.value)} />
        </label>
        <div>
          <button type="button" disabled={!scope || !accessToken || price === "" || asOfDate === "" || isSaving || outcomeUnknown} onClick={() => void save()}>
            {isSaving ? t("Saving…") : t("Save manual price")}
          </button>
          <button type="button" className="secondary-button" disabled={isSaving || outcomeUnknown} onClick={(event) => cancelEdit(event.currentTarget)}>
            {t("Cancel")}
          </button>
        </div>
        {notice}
      </div>
    );
  }

  return (
    <div>
      {available ? <ValuationReadout item={item} /> : <span className="market-unavailable">{t("Market valuation unavailable")}</span>}
      <div>
        <button ref={editTrigger} type="button" className="secondary-button" disabled={!scope || !accessToken || isSaving || outcomeUnknown} onClick={beginEdit}>
          {available ? t("Edit manual price") : t("Add manual price")}
        </button>
        {available ? (
          <button type="button" className="secondary-button" disabled={!scope || !accessToken || isSaving || outcomeUnknown} onClick={(event) => void clear(event.currentTarget)}>
            {isSaving ? t("Clearing…") : t("Clear manual price")}
          </button>
        ) : null}
      </div>
      {notice}
    </div>
  );
}

function ValuationReadout({ item }: { item: PortfolioPositionProjection }) {
  const { t, language } = useLocale();
  if (item.marketValuation.status !== "AVAILABLE") {
    return null;
  }
  const valuation = item.marketValuation;
  return (
    <div>
      <small>{t("Source: Manual · Price as of")} {formatDateForDisplay(valuation.asOf, language)}</small>
      <div>{t("Manual price:")} <strong>{formatMoney(valuation.marketPrice, language)}</strong></div>
      <div>{t("Market value:")} <strong>{formatMoney(valuation.marketValue, language)}</strong></div>
      <div>{t("Unrealized P/L:")} <strong>{formatMoney(valuation.unrealizedGain, language)}</strong></div>
      <div>{t("Unrealized return:")} <strong>{formatRatioAsPercent(valuation.unrealizedReturn, language)}</strong></div>
      <div>{t("Valued-position allocation:")} <strong>{formatRatioAsPercent(valuation.marketWeight, language)}</strong></div>
    </div>
  );
}
