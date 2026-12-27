/** Move focus before an owned control is disabled or removed. No global focus trap. */
export function handoffOwnedFocus(scope: Element | null, target: HTMLElement | null): boolean {
  if (!scope || !target || !target.isConnected || target.matches(":disabled") || target.closest("[hidden], [inert]")) return false;
  const active = scope.ownerDocument.activeElement;
  if (!active || active === scope.ownerDocument.body || !scope.contains(active)) return false;
  target.focus();
  return target.ownerDocument.activeElement === target;
}

/** Restore after a committed replacement, only when the previously focused node was lost. */
export function restoreReplacedFocus(origin: Element | null, target: HTMLElement | null): boolean {
  if (!origin || !target || !target.isConnected || target.matches(":disabled") || target.closest("[hidden], [inert]")) return false;
  const doc = target.ownerDocument;
  if (origin.ownerDocument !== doc || origin.isConnected || (doc.activeElement !== doc.body && doc.activeElement !== doc.documentElement)) return false;
  target.focus();
  return doc.activeElement === target;
}
