// Keep the real AuthShell, pages, forms, access recovery, import guards,
// idempotency journal and API client. Only unrelated views/routing are mocked.
import { resolve as resolveAuthShell } from "./targeted-qa-auth-shell-loader.mjs";
const fixture = new URL("./targeted-qa-portfolio-read-fixtures.mjs", import.meta.url).href;
export async function resolve(specifier, context, nextResolve) {
  if (specifier === "next/link" ||
      /(?:^|\/)features\/locale\/LocaleProvider(?:\.tsx)?$/.test(specifier) ||
      /(?:^|\/)features\/portfolio\/components\/(?:CashFlowIncomeBlock|PositionsBlock|TransactionRepairControls)(?:\.tsx)?$/.test(specifier)) {
    return { url: fixture, shortCircuit: true };
  }
  return resolveAuthShell(specifier, context, nextResolve);
}
