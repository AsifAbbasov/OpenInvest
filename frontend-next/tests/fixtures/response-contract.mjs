// Synthetic wire fixtures, shared by HTTP-boundary tests. No live credentials.
import { readFileSync } from "node:fs";
export const uuid = "11111111-1111-4111-8111-111111111111";
export const timestamp = "2026-07-11T00:00:00Z";
export const businessDate = "2026-07-11";
export const meta = { requestId: uuid, traceId: "2".repeat(32), generatedAt: timestamp };
export const money = (amount = "0.00000000") => ({ amount, currency: "RUB" });
export const authData = () => ({ user: { id: uuid, email: "investor@example.test", language: "en", theme: "system", timezone: "UTC", privacyMode: true, createdAt: timestamp }, session: { accessToken: "synthetic-access-token-only", accessTokenExpiresAt: "2026-07-11T00:15:00Z", csrfToken: "synthetic-csrf-token-only" } });
export const summary = () => ({ portfolioId: uuid, asOfDate: businessDate, totalValue: money(), cashValue: money(), stockValue: money(), bondValue: money(), investedCapital: money(), dividendsReceived: money(), couponsReceived: money(), nominalReturnRate: null, xirr: null, realReturn: null, purchasingPower: { portfolioValue: money(), asOfDate: businessDate, equivalents: [] }, positions: [], calculation: { methodologyVersion: "stage-03-71-position-cost-snapshot-v2", calculatedAt: timestamp, inputsAsOf: businessDate } });
export const positions = () => ({ items: [], totalAcquisitionBasis: money(), valuationSummary: { status: "COMPLETE", valuedPositions: 0, totalOpenPositions: 0, valuedPositionsMarketValue: money(), valuedPositionsAcquisitionBasis: money(), totalAcquisitionBasis: money(), unrealizedGain: money(), cashValue: money(), currentPortfolioValue: money() }, calculation: { methodologyVersion: "portfolio-position-projection-v2-manual-valuation", inputsAsOf: null } });
export const unknownReceipt = () => ({ status: "UNKNOWN", commandId: uuid, advancedRevision: null, terminalAt: null, replayAvailable: false });
export const committedReceipt = () => ({ ...unknownReceipt(), status: "COMMITTED", method: "PUT", intentHash: "a".repeat(64), baseFence: "v2:0:1", advancedRevision: "1", terminalAt: timestamp, replayAvailable: true });
// Canonical OpenAPI response fixtures, not fabricated partial successes.
export const contractExample = (file, key) => JSON.parse(readFileSync(new URL(`../../../openapi/examples/${file}.json`, import.meta.url), "utf8"))[key].value.data;
