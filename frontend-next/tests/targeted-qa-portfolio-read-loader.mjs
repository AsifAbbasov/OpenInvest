// Keep the real AuthShell, portfolio pages, load guards and API client.
// Replace only unrelated presentation surfaces and Next.js routing.
import { resolve as resolveAuthShell } from "./targeted-qa-auth-shell-loader.mjs";
const fixture = new URL("./targeted-qa-portfolio-read-fixtures.mjs", import.meta.url).href;
export async function resolve(specifier, context, nextResolve) {
  if (specifier === "next/link" ||
      /(?:^|\/)features\/locale\/LocaleProvider(?:\.tsx)?$/.test(specifier) ||
      /(?:^|\/)features\/portfolio\/components\/(?:CreatePortfolioForm|AddTransactionForm|CashFlowIncomeBlock|ImportUploadReviewPanel|PositionsBlock|TransactionRepairControls)(?:\.tsx)?$/.test(specifier)) {
    return { url: fixture, shortCircuit: true };
  }
  return resolveAuthShell(specifier, context, nextResolve);
}
