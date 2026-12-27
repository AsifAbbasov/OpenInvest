import type {
  AuthData, AuthSession, RegistrationAcknowledgment, PortfolioSummary,
  PortfolioPositionsProjection, ValuationCommandState, ValuationCommandReceipt,
  Portfolio, Asset, AssetSummary, ListData, Transaction, TransactionReversal,
  ImportReviewResult, ImportAppendResult, PortfolioCashFlowProjection, PortfolioReturnProjection,
  DividendCalculation, CorporateActionProjection,
} from "./openinvest.ts";

type RecordValue = Record<string, unknown>;
export type ResponseValidator<T> = (value: unknown) => value is T;
const record = (value: unknown): value is RecordValue =>
  typeof value === "object" && value !== null && !Array.isArray(value);
// Closed OpenAPI object contracts: optional properties are allowed only when declared.
const closed = (value: unknown, fields: string): value is RecordValue =>
  record(value) && Object.keys(value).every(key => fields.split(" ").includes(key));
const text = (value: unknown): value is string => typeof value === "string";
const nonempty = (value: unknown): value is string => text(value) && value.length > 0;
const uuid = (value: unknown): value is string =>
  text(value) && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const token = (value: unknown): value is string => text(value) && value.length >= 20;
const decimal = (value: unknown): value is string =>
  text(value) && /^-?(0|[1-9][0-9]{0,19})(\.[0-9]{1,8})?$/.test(value);
const nonnegative = (value: unknown): value is string => decimal(value) && !value.startsWith("-");
const positive = (value: unknown): value is string => nonnegative(value) && /[1-9]/.test(value);
const ratio = (value: unknown): value is string => text(value) && /^(0(\.[0-9]{1,8})?|1(\.0{1,8})?)$/.test(value);
const count = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const oneOf = (value: unknown, choices: readonly string[]) => text(value) && choices.includes(value);
const nullable = (value: unknown, check: (item: unknown) => boolean) => value === null || check(value);
const arrayOf = (value: unknown, check: (item: unknown) => boolean) => Array.isArray(value) && value.every(check);
function date(value: unknown): value is string {
  if (!text(value) || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
  const parsed = new Date(value + "T00:00:00Z");
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}
export function timestamp(value: unknown): value is string {
  return text(value) && /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?Z$/.test(value) &&
    date(value.slice(0, 10)) && Number.isFinite(Date.parse(value));
}
function receiptTimestamp(value: unknown): boolean {
  return text(value) && /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(value) &&
    date(value.slice(0, 10)) && Number.isFinite(Date.parse(value));
}
function money(value: unknown, amount: (item: unknown) => boolean = decimal): boolean {
  return closed(value, "amount currency") && value.currency === "RUB" && amount(value.amount);
}
const nonnegativeMoney = (value: unknown) => money(value, nonnegative);
const positiveMoney = (value: unknown) => money(value, positive);
const ticker = (value: unknown) => text(value) && /^[A-Z0-9]{1,32}$/.test(value);
const assetType = (value: unknown) => oneOf(value, ["STOCK", "BOND"]);

export const authSession: ResponseValidator<AuthSession> = (value): value is AuthSession =>
  closed(value, "accessToken accessTokenExpiresAt csrfToken") && token(value.accessToken) && timestamp(value.accessTokenExpiresAt) && token(value.csrfToken);
export const authData: ResponseValidator<AuthData> = (value): value is AuthData => {
  if (!closed(value, "user session") || !closed(value.user, "id email language theme timezone privacyMode createdAt")) return false;
  const user = value.user;
  return uuid(user.id) && text(user.email) && /^[^\s@]+@[^\s@]+$/.test(user.email) &&
    oneOf(user.language, ["en", "ru"]) && oneOf(user.theme, ["system", "light", "dark"]) &&
    nonempty(user.timezone) && typeof user.privacyMode === "boolean" && timestamp(user.createdAt) && authSession(value.session);
};
export const registration: ResponseValidator<RegistrationAcknowledgment> = (value): value is RegistrationAcknowledgment =>
  closed(value, "status message") && value.status === "REQUEST_ACCEPTED" && value.message === "If this address is eligible, instructions will be sent." &&
  !Object.keys(value).some(key => key !== "status" && key !== "message");
export const accountReady: ResponseValidator<{ status: "ACCOUNT_READY" }> = (value): value is { status: "ACCOUNT_READY" } =>
  closed(value, "status") && value.status === "ACCOUNT_READY" && Object.keys(value).length === 1;
export const logoutResult: ResponseValidator<{ revoked: boolean }> = (value): value is { revoked: boolean } =>
  closed(value, "revoked") && typeof value.revoked === "boolean";

function realReturn(value: unknown): boolean {
  return closed(value, "nominalReturnRate inflationRate realReturnRate nominalGain realGain fromDate toDate methodologyVersion") && decimal(value.nominalReturnRate) && decimal(value.inflationRate) && decimal(value.realReturnRate) &&
    money(value.nominalGain) && money(value.realGain) && date(value.fromDate) && date(value.toDate) && text(value.methodologyVersion);
}
function equivalent(value: unknown): boolean {
  return closed(value, "category label unitPrice quantity source") && oneOf(value.category, ["IPHONE", "MACBOOK", "AVERAGE_SALARY", "FOOD_BASKET", "UTILITIES", "APARTMENT_RENT", "CAR", "SQUARE_METER"]) &&
    nonempty(value.label) && [...value.label].length <= 120 && positiveMoney(value.unitPrice) && nonnegative(value.quantity) &&
    closed(value.source, "code observedAt") && text(value.source.code) && /^[A-Z][A-Z0-9_]*$/.test(value.source.code) && timestamp(value.source.observedAt);
}
function summaryPosition(value: unknown): boolean {
  return closed(value, "ticker assetType quantity weightedAverageCost marketPrice marketValue unrealizedGain weight") && ticker(value.ticker) && assetType(value.assetType) && nonnegative(value.quantity) &&
    nonnegativeMoney(value.weightedAverageCost) && nonnegativeMoney(value.marketPrice) && nonnegativeMoney(value.marketValue) &&
    money(value.unrealizedGain) && nonnegative(value.weight);
}
export const portfolioSummary: ResponseValidator<PortfolioSummary> = (value): value is PortfolioSummary => {
  if (!closed(value, "portfolioId asOfDate totalValue cashValue stockValue bondValue investedCapital dividendsReceived couponsReceived nominalReturnRate xirr realReturn purchasingPower positions calculation") || !closed(value.purchasingPower, "portfolioValue asOfDate equivalents") || !closed(value.calculation, "methodologyVersion calculatedAt inputsAsOf")) return false;
  const power = value.purchasingPower, calculation = value.calculation;
  return uuid(value.portfolioId) && date(value.asOfDate) && money(value.totalValue) && money(value.cashValue) &&
    [value.stockValue, value.bondValue, value.investedCapital, value.dividendsReceived, value.couponsReceived].every(nonnegativeMoney) &&
    nullable(value.nominalReturnRate, decimal) && nullable(value.xirr, decimal) && nullable(value.realReturn, realReturn) &&
    money(power.portfolioValue) && date(power.asOfDate) && arrayOf(power.equivalents, equivalent) && arrayOf(value.positions, summaryPosition) &&
    text(calculation.methodologyVersion) && /^[a-z0-9-]+-v[0-9]+$/.test(calculation.methodologyVersion) &&
    timestamp(calculation.calculatedAt) && date(calculation.inputsAsOf);
};

function marketValuation(value: unknown): boolean {
  if (!closed(value, "status reason source marketPrice marketValue unrealizedGain unrealizedReturn marketWeight provider asOf") || value.provider !== null) return false;
  if (value.status === "UNAVAILABLE") {
    return value.reason === "NO_APPROVED_MARKET_PRICE_SOURCE" &&
      [value.source, value.marketPrice, value.marketValue, value.unrealizedGain, value.unrealizedReturn, value.marketWeight, value.asOf].every(item => item === null);
  }
  return value.status === "AVAILABLE" && value.reason === null && value.source === "USER_SUPPLIED" &&
    positiveMoney(value.marketPrice) && nonnegativeMoney(value.marketValue) && money(value.unrealizedGain) &&
    nullable(value.unrealizedReturn, decimal) && nullable(value.marketWeight, ratio) && date(value.asOf);
}
function position(value: unknown): boolean {
  return closed(value, "ticker assetType quantity weightedAverageCost acquisitionBasis acquisitionBasisWeight marketValuation") && ticker(value.ticker) && assetType(value.assetType) && positive(value.quantity) &&
    positiveMoney(value.weightedAverageCost) && nonnegativeMoney(value.acquisitionBasis) &&
    nullable(value.acquisitionBasisWeight, ratio) && marketValuation(value.marketValuation);
}
export const positionsProjection: ResponseValidator<PortfolioPositionsProjection> = (value): value is PortfolioPositionsProjection => {
  if (!closed(value, "items totalAcquisitionBasis valuationSummary calculation") || !closed(value.valuationSummary, "status valuedPositions totalOpenPositions valuedPositionsMarketValue valuedPositionsAcquisitionBasis totalAcquisitionBasis unrealizedGain cashValue currentPortfolioValue") || !closed(value.calculation, "methodologyVersion inputsAsOf")) return false;
  const summary = value.valuationSummary;
  return Array.isArray(value.items) && arrayOf(value.items, position) && nonnegativeMoney(value.totalAcquisitionBasis) && oneOf(summary.status, ["PARTIAL", "COMPLETE"]) &&
    count(summary.valuedPositions) && count(summary.totalOpenPositions) &&
    summary.totalOpenPositions === value.items.length &&
    summary.valuedPositions === value.items.filter(item => record(item) && record(item.marketValuation) && item.marketValuation.status === "AVAILABLE").length &&
    (summary.status === "COMPLETE" ? summary.valuedPositions === summary.totalOpenPositions && summary.currentPortfolioValue !== null :
      summary.valuedPositions < summary.totalOpenPositions && summary.currentPortfolioValue === null) &&
    [summary.valuedPositionsMarketValue, summary.valuedPositionsAcquisitionBasis, summary.totalAcquisitionBasis].every(nonnegativeMoney) &&
    money(summary.unrealizedGain) && money(summary.cashValue) && nullable(summary.currentPortfolioValue, money) &&
    value.calculation.methodologyVersion === "portfolio-position-projection-v2-manual-valuation" && nullable(value.calculation.inputsAsOf, date);
};

function revision(value: unknown, allowZero: boolean): value is string {
  return text(value) && (allowZero ? /^(0|[1-9][0-9]{0,18})$/ : /^[1-9][0-9]{0,18}$/).test(value) &&
    (value.length < 19 || value <= "9223372036854775807");
}
function fence(value: unknown): boolean {
  if (!text(value)) return false;
  const parts = value.split(":");
  return parts.length === 3 && parts[0] === "v2" && revision(parts[1], true) && (parts[2] === "none" || revision(parts[2], false));
}
const valuationUUID = (value: unknown): value is string => uuid(value) && value === value.toLowerCase() && value !== "00000000-0000-0000-0000-000000000000";
export const valuationState: ResponseValidator<ValuationCommandState> = (value): value is ValuationCommandState =>
  closed(value, "assetId fence legacyCutoverId") && valuationUUID(value.assetId) && fence(value.fence) && nullable(value.legacyCutoverId, valuationUUID);
export const valuationReceipt: ResponseValidator<ValuationCommandReceipt> = (value): value is ValuationCommandReceipt => {
  if (!closed(value, "status commandId method intentHash baseFence advancedRevision terminalAt replayAvailable") || !valuationUUID(value.commandId) || typeof value.replayAvailable !== "boolean") return false;
  if (value.status === "UNKNOWN") return value.advancedRevision === null && value.terminalAt === null && !value.replayAvailable &&
    value.method === undefined && value.intentHash === undefined && value.baseFence === undefined;
  if (!oneOf(value.status, ["COMMITTED", "CANCELLED", "FENCED"]) || !oneOf(value.method, ["PUT", "DELETE"]) ||
    !text(value.intentHash) || !/^[0-9a-f]{64}$/.test(value.intentHash) || !fence(value.baseFence) || !receiptTimestamp(value.terminalAt)) return false;
  return value.status === "FENCED" ? value.advancedRevision === null && !value.replayAvailable :
    revision(value.advancedRevision, false) && text(value.baseFence) &&
    value.advancedRevision === (BigInt(value.baseFence.split(":")[1]) + BigInt(1)).toString() &&
    (value.status === "COMMITTED" || !value.replayAvailable);
};

// Endpoint-specific response contracts. Keep wire decimals as strings; never
// reconstruct financial values from binary floating point.
const bounded = (value: unknown, min: number, max: number): value is string =>
  text(value) && [...value].length >= min && [...value].length <= max;
const optional = (value: unknown, check: (item: unknown) => boolean) => value === undefined || check(value);
const hash = (value: unknown) => text(value) && /^[a-f0-9]{64}$/.test(value);
const code = (value: unknown) => text(value) && /^[A-Z0-9_]+$/.test(value);
const atLeast = (value: unknown, min: number) => count(value) && value >= min;
const nonemptyArray = (value: unknown, check: (item: unknown) => boolean) =>
  Array.isArray(value) && value.length > 0 && value.every(check);
const transactionType = (value: unknown) => oneOf(value, ["BUY", "SELL", "DIVIDEND", "COUPON", "FEE", "TAX", "DEPOSIT", "WITHDRAWAL"]);

export const portfolio: ResponseValidator<Portfolio> = (value): value is Portfolio =>
  closed(value, "id name baseCurrency version createdAt updatedAt") && uuid(value.id) && bounded(value.name, 1, 100) && value.baseCurrency === "RUB" &&
  atLeast(value.version, 1) && timestamp(value.createdAt) && timestamp(value.updatedAt);
function pagination(value: unknown): boolean {
  return closed(value, "nextCursor hasMore limit") && nullable(value.nextCursor, item => bounded(item, 0, 512)) &&
    typeof value.hasMore === "boolean" && count(value.limit) && value.limit >= 1 && value.limit <= 100;
}
export function listOf<T>(item: ResponseValidator<T>): ResponseValidator<ListData<T>> {
  return (value): value is ListData<T> => closed(value, "items pagination") && arrayOf(value.items, item) && pagination(value.pagination);
}
const assetSummaryFields = (value: RecordValue): boolean =>
  ticker(value.ticker) && bounded(value.name, 1, 200) && assetType(value.assetType) &&
  value.currency === "RUB" && positive(value.lotSize) && nullable(value.lastPrice, nonnegativeMoney);
const isin = (value: unknown) => text(value) && /^[A-Z]{2}[A-Z0-9]{9}[0-9]$/.test(value);

export const assetSummary: ResponseValidator<AssetSummary> = (value): value is AssetSummary =>
  closed(value, "ticker name assetType currency lotSize lastPrice") && assetSummaryFields(value);
export const asset: ResponseValidator<Asset> = (value): value is Asset => {
  if (!closed(value, "ticker name assetType currency market lotSize status lastPrice priceAsOf source stock bond") || value.market !== "MOEX" || !oneOf(value.status, ["ACTIVE", "INACTIVE", "MATURED"]) ||
      !nullable(value.priceAsOf, timestamp) || !closed(value.source, "code observedAt") || !text(value.source.code) ||
      !/^[A-Z][A-Z0-9_]*$/.test(value.source.code) || !timestamp(value.source.observedAt)) return false;
  const details = value.assetType === "STOCK"
    ? closed(value.stock, "sector isin") && bounded(value.stock.sector, 1, 100) && isin(value.stock.isin) && value.bond === undefined
    : closed(value.bond, "isin faceValue maturityDate couponType couponRate") && isin(value.bond.isin) && positiveMoney(value.bond.faceValue) && date(value.bond.maturityDate) &&
      oneOf(value.bond.couponType, ["FIXED", "FLOATING", "ZERO"]) && optional(value.bond.couponRate, item => nullable(item, nonnegative)) && value.stock === undefined;
  return details && assetSummaryFields(value);
};
export const transaction: ResponseValidator<Transaction> = (value): value is Transaction => {
  if (!closed(value, "id portfolioId transactionType status ticker quantity unitPrice grossAmount commission tax tradeDate settlementDate note revision createdAt updatedAt") || !uuid(value.id) || !uuid(value.portfolioId) || !transactionType(value.transactionType) ||
      !oneOf(value.status, ["ACTIVE", "CORRECTED", "REVERSED"]) || !nullable(value.ticker, ticker) ||
      !nullable(value.quantity, nonnegative) || !nullable(value.unitPrice, nonnegativeMoney) ||
      ![value.grossAmount, value.commission, value.tax].every(nonnegativeMoney) || !date(value.tradeDate) ||
      !nullable(value.settlementDate, date) || !optional(value.note, item => nullable(item, note => bounded(note, 0, 500))) ||
      !atLeast(value.revision, 1) || !timestamp(value.createdAt) || !timestamp(value.updatedAt)) return false;
  switch (value.transactionType) {
    case "BUY": case "SELL": return ticker(value.ticker) && positive(value.quantity) && positiveMoney(value.unitPrice);
    case "DIVIDEND": case "COUPON": return ticker(value.ticker) && value.unitPrice === null;
    case "FEE": case "TAX": return value.quantity === null && value.unitPrice === null;
    default: return value.ticker === null && value.quantity === null && value.unitPrice === null;
  }
};
export const transactionReversal: ResponseValidator<TransactionReversal> = (value): value is TransactionReversal =>
  closed(value, "transactionId reversalTransactionId status effectiveDate") && uuid(value.transactionId) && uuid(value.reversalTransactionId) && value.status === "REVERSED" && date(value.effectiveDate);
function importCandidate(value: unknown): boolean {
  return closed(value, "transactionType ticker quantity unitPrice grossAmount commission tax tradeDate settlementDate safeNote") && transactionType(value.transactionType) && optional(value.ticker, ticker) &&
    optional(value.quantity, positive) && optional(value.unitPrice, positiveMoney) &&
    [value.grossAmount, value.commission, value.tax].every(nonnegativeMoney) && date(value.tradeDate) &&
    optional(value.settlementDate, date) && optional(value.safeNote, item => bounded(item, 0, 500));
}
function importRow(value: unknown): boolean {
  return closed(value, "rowNumber rowHash status reasonCodes fingerprint candidate") && atLeast(value.rowNumber, 2) && hash(value.rowHash) &&
    oneOf(value.status, ["APPENDABLE", "DUPLICATE", "CONFLICT", "INVALID"]) && arrayOf(value.reasonCodes, code) &&
    optional(value.fingerprint, hash) && optional(value.candidate, importCandidate);
}
export const importReview: ResponseValidator<ImportReviewResult> = (value): value is ImportReviewResult => {
  if (!closed(value, "portfolioId sourceKind sourceAccountLabel sourceFileHash reviewToken retentionPolicy reviewGuarantee summary rows") || !closed(value.summary, "totalRows appendableRows duplicateRows conflictRows invalidRows")) return false;
  const summary = value.summary;
  return uuid(value.portfolioId) && value.sourceKind === "USER_UPLOADED_FILE" && bounded(value.sourceAccountLabel, 0, 120) &&
    hash(value.sourceFileHash) && bounded(value.reviewToken, 32, 16384) && value.retentionPolicy === "TRANSIENT_NOT_STORED" &&
    value.reviewGuarantee === "SIGNED_REVIEW_TOKEN_APPEND_RERUNS_REVIEW_AND_STORE_CHECKS" &&
    [summary.totalRows, summary.appendableRows, summary.duplicateRows, summary.conflictRows, summary.invalidRows].every(count) &&
    Array.isArray(value.rows) && value.rows.length <= 100 && arrayOf(value.rows, importRow);
};
export const importAppend: ResponseValidator<ImportAppendResult> = (value): value is ImportAppendResult =>
  closed(value, "portfolioId sourceKind sourceFileHash parsedRowCount acceptedRowCount nonAppendedRowCount appendedTransactionIds snapshotDatesRebuilt auditActionCode nonSensitiveWarnings appendValidationPolicy rawPayloadRetentionRule") && uuid(value.portfolioId) && value.sourceKind === "USER_UPLOADED_FILE" && hash(value.sourceFileHash) &&
  count(value.parsedRowCount) && atLeast(value.acceptedRowCount, 1) && count(value.nonAppendedRowCount) &&
  nonemptyArray(value.appendedTransactionIds, uuid) && nonemptyArray(value.snapshotDatesRebuilt, date) &&
  value.auditActionCode === "IMPORT_APPEND_BATCH" && arrayOf(value.nonSensitiveWarnings, code) &&
  value.appendValidationPolicy === "REVIEW_RERUN_AND_ATOMIC_STORE_REVALIDATION" && value.rawPayloadRetentionRule === "RAW_CSV_NOT_STORED";
function cashFlowTotals(value: unknown): boolean {
  return closed(value, "deposits withdrawals buyOutflows sellInflows dividendsGross couponsGross fees taxes netExternalFlow netInvestmentIncome netCashFlow") && [value.deposits, value.withdrawals, value.buyOutflows, value.sellInflows, value.dividendsGross, value.couponsGross, value.fees, value.taxes].every(nonnegativeMoney) &&
    [value.netExternalFlow, value.netInvestmentIncome, value.netCashFlow].every(item => money(item));
}
export const cashFlow: ResponseValidator<PortfolioCashFlowProjection> = (value): value is PortfolioCashFlowProjection =>
  closed(value, "portfolioId fromDate toDate totals periods calculation") && uuid(value.portfolioId) && nullable(value.fromDate, date) && nullable(value.toDate, date) &&
  cashFlowTotals(value.totals) && arrayOf(value.periods, item => closed(item, "month totals") && text(item.month) && /^\d{4}-(0[1-9]|1[0-2])$/.test(item.month) && cashFlowTotals(item.totals)) &&
  closed(value.calculation, "methodologyVersion inputsAsOf") && value.calculation.methodologyVersion === "portfolio-cash-flow-income-v1" && nullable(value.calculation.inputsAsOf, date);
export const portfolioReturn: ResponseValidator<PortfolioReturnProjection> = (value): value is PortfolioReturnProjection => {
  if (!closed(value, "portfolioId asOfDate status reason xirr externalCashFlows terminalPortfolioValue calculation") || !uuid(value.portfolioId) || !date(value.asOfDate) || !closed(value.calculation, "methodologyVersion dayCountConvention") ||
      value.calculation.methodologyVersion !== "portfolio-xirr-v1" || value.calculation.dayCountConvention !== "ACT/365" ||
      !Array.isArray(value.externalCashFlows) || !arrayOf(value.externalCashFlows, item => closed(item, "date amount") && date(item.date) && decimal(item.amount))) return false;
  if (value.status === "AVAILABLE") return value.reason === null && decimal(value.xirr) && /\.[0-9]{8}$/.test(value.xirr) &&
    value.externalCashFlows.length > 0 && positiveMoney(value.terminalPortfolioValue);
  return value.status === "UNAVAILABLE" && oneOf(value.reason, ["INCOMPLETE_VALUATION", "NO_EXTERNAL_CONTRIBUTIONS", "INSUFFICIENT_DATE_SPAN", "NO_SIGN_CHANGE", "NON_POSITIVE_TERMINAL_VALUE", "AMBIGUOUS_MULTIPLE_ROOTS", "NUMERICAL_SOLUTION_FAILED"]) &&
    value.xirr === null && nullable(value.terminalPortfolioValue, money);
};
export const dividend: ResponseValidator<DividendCalculation> = (value): value is DividendCalculation =>
  closed(value, "ticker quantity dividendPerUnit grossDividend positionCost grossYield taxIncluded methodologyVersion") && text(value.ticker) && positive(value.quantity) && nonnegativeMoney(value.dividendPerUnit) && nonnegativeMoney(value.grossDividend) &&
  nullable(value.positionCost, positiveMoney) && (value.positionCost === null ? value.grossYield === null : nonnegative(value.grossYield)) &&
  value.taxIncluded === false && text(value.methodologyVersion);
const eventId = (value: unknown) => text(value) && /^[A-Za-z0-9._:-]{1,128}$/.test(value);
function corporateEvent(value: unknown): boolean {
  return closed(value, "eventId instrumentId kind status recordDate paymentDate amountPerUnit supersedesEventId asOf retrievedAt provenance") && eventId(value.eventId) && ticker(value.instrumentId) && oneOf(value.kind, ["DIVIDEND", "COUPON"]) &&
    oneOf(value.status, ["ANNOUNCED", "CONFIRMED", "PAID", "CANCELLED"]) && nullable(value.recordDate, date) && nullable(value.paymentDate, date) &&
    nullable(value.amountPerUnit, item => closed(item, "amount currency") && nonnegative(item.amount) && text(item.currency) && /^[A-Z]{3}$/.test(item.currency)) &&
    nullable(value.supersedesEventId, eventId) && timestamp(value.asOf) && timestamp(value.retrievedAt) &&
    closed(value.provenance, "provider") && text(value.provenance.provider) && /^[A-Z0-9_]{1,64}$/.test(value.provenance.provider);
}
export const corporateActions: ResponseValidator<CorporateActionProjection> = (value): value is CorporateActionProjection => {
  if (!closed(value, "calendar heatmap coverage") || !closed(value.coverage, "inputMode instrumentIds from to")) return false;
  const coverage = value.coverage;
  return arrayOf(value.calendar, item => closed(item, "effectiveDate event") && date(item.effectiveDate) && corporateEvent(item.event)) &&
    arrayOf(value.heatmap, item => closed(item, "date totalCount dividendCount couponCount announcedCount confirmedCount paidCount cancelledCount") && date(item.date) && [item.totalCount, item.dividendCount, item.couponCount, item.announcedCount, item.confirmedCount, item.paidCount, item.cancelledCount].every(count)) &&
    coverage.inputMode === "PROVIDER" && Array.isArray(coverage.instrumentIds) && nonemptyArray(coverage.instrumentIds, ticker) &&
    new Set(coverage.instrumentIds).size === coverage.instrumentIds.length && date(coverage.from) && date(coverage.to);
};

// Status must identify the requested command. A successful cancellation has a
// terminal receipt with the exact original intent, even if already committed.
export function receiptFor(commandId: string, intent?: { method: "PUT" | "DELETE"; baseFence: string; intentHash: string }): ResponseValidator<ValuationCommandReceipt> {
  return (value): value is ValuationCommandReceipt => valuationReceipt(value) && value.commandId === commandId &&
    (!intent || (value.status !== "UNKNOWN" && value.method === intent.method && value.baseFence === intent.baseFence && value.intentHash === intent.intentHash));
}
