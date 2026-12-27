import { httpErrorMessage, isGatewayTimeout } from "./error-message.ts";
import { authData, authSession, registration, accountReady, logoutResult, portfolioSummary, positionsProjection, valuationState, receiptFor, portfolio, listOf, assetSummary, asset, transaction, transactionReversal, importReview, importAppend, cashFlow, portfolioReturn, dividend, corporateActions, timestamp, type ResponseValidator } from "./response-validation.ts";

export type Money = {
  amount: string;
  currency: "RUB";
};

export type Portfolio = {
  id: string;
  name: string;
  baseCurrency: "RUB";
  version: number;
  createdAt: string;
  updatedAt: string;
};

export type AuthUser = {
  id: string;
  email: string;
  language: string;
  theme: string;
  timezone: string;
  privacyMode: boolean;
  createdAt: string;
};

export type AuthSession = {
  accessToken: string;
  accessTokenExpiresAt: string;
  csrfToken: string;
};

export type AuthData = {
  user: AuthUser;
  session: AuthSession;
};

export type RegisterPayload = { email: string };
export type RegistrationAcknowledgment = {
  status: "REQUEST_ACCEPTED";
  message: string;
};
export type VerifyEmailPayload = {
  token: string;
  password: string;
  language: "en" | "ru";
  theme: "system" | "light" | "dark";
  timezone: string;
};

export type LoginPayload = {
  email: string;
  password: string;
};

export type LogoutPayload = {
  allSessions: boolean;
};

export type PortfolioSummary = {
  portfolioId: string;
  asOfDate: string;
  totalValue: Money;
  cashValue: Money;
  stockValue: Money;
  bondValue: Money;
  investedCapital: Money;
  dividendsReceived: Money;
  couponsReceived: Money;
  nominalReturnRate: string | null;
  xirr: string | null;
  realReturn: {
    nominalReturnRate: string;
    inflationRate: string;
    realReturnRate: string;
    nominalGain: Money;
    realGain: Money;
    fromDate: string;
    toDate: string;
    methodologyVersion: string;
  } | null;
  purchasingPower: {
    portfolioValue: Money;
    asOfDate: string;
    equivalents: unknown[];
  };
  positions: unknown[];
  calculation: {
    methodologyVersion: string;
    calculatedAt: string;
    inputsAsOf: string;
  };
};

export type TransactionType =
  | "BUY"
  | "SELL"
  | "DIVIDEND"
  | "COUPON"
  | "FEE"
  | "TAX"
  | "DEPOSIT"
  | "WITHDRAWAL";

export type Transaction = {
  id: string;
  portfolioId: string;
  transactionType: TransactionType;
  status: "ACTIVE" | "CORRECTED" | "REVERSED";
  ticker: string | null;
  quantity: string | null;
  unitPrice: Money | null;
  grossAmount: Money;
  commission: Money;
  tax: Money;
  tradeDate: string;
  settlementDate: string | null;
  note?: string | null;
  revision: number;
  createdAt: string;
  updatedAt: string;
};

export type CreatePortfolioPayload = {
  name: string;
  baseCurrency: "RUB";
};

export type CorrectTransactionPayload = {
  expectedRevision: number;
  reason: string;
  corrected: CreateTransactionPayload;
};

export type ReverseTransactionPayload = {
  expectedRevision: number;
  reason: string;
  effectiveDate: string;
};

export type TransactionReversal = {
  transactionId: string;
  reversalTransactionId: string;
  status: "REVERSED";
  effectiveDate: string;
};

export type CreateTransactionPayload = {
  transactionType: TransactionType;
  ticker: string | null;
  quantity: string | null;
  unitPrice: Money | null;
  grossAmount?: Money | null;
  commission: Money;
  tax: Money;
  tradeDate: string;
  settlementDate: string | null;
  note?: string | null;
};

export type ImportReviewStatus =
  | "APPENDABLE"
  | "DUPLICATE"
  | "CONFLICT"
  | "INVALID";

export type ImportDecisionAction = "APPROVE" | "IGNORE" | "REJECT";

export type ImportSummary = {
  totalRows: number;
  appendableRows: number;
  duplicateRows: number;
  conflictRows: number;
  invalidRows: number;
};

export type ImportCandidate = {
  transactionType: TransactionType;
  ticker?: string;
  quantity?: string;
  unitPrice?: Money;
  grossAmount: Money;
  commission: Money;
  tax: Money;
  tradeDate: string;
  settlementDate?: string;
  safeNote?: string;
};

export type ImportRowReview = {
  rowNumber: number;
  rowHash: string;
  status: ImportReviewStatus;
  reasonCodes: string[];
  fingerprint?: string;
  candidate?: ImportCandidate;
};

export type ImportReviewResult = {
  portfolioId: string;
  sourceKind: "USER_UPLOADED_FILE";
  sourceAccountLabel: string;
  sourceFileHash: string;
  reviewToken: string;
  retentionPolicy: "TRANSIENT_NOT_STORED";
  reviewGuarantee: "SIGNED_REVIEW_TOKEN_APPEND_RERUNS_REVIEW_AND_STORE_CHECKS";
  summary: ImportSummary;
  rows: ImportRowReview[];
};

export type ImportDecision = {
  rowNumber: number;
  rowHash: string;
  action: ImportDecisionAction;
};

export type ImportAppendResult = {
  portfolioId: string;
  sourceKind: "USER_UPLOADED_FILE";
  sourceFileHash: string;
  parsedRowCount: number;
  acceptedRowCount: number;
  nonAppendedRowCount: number;
  appendedTransactionIds: string[];
  snapshotDatesRebuilt: string[];
  auditActionCode: "IMPORT_APPEND_BATCH";
  nonSensitiveWarnings: string[];
  appendValidationPolicy: "REVIEW_RERUN_AND_ATOMIC_STORE_REVALIDATION";
  rawPayloadRetentionRule: "RAW_CSV_NOT_STORED";
};

export type ImportReviewPayload = {
  sourceAccountLabel?: string;
  csvPayload: string;
};

export type ImportAppendPayload = ImportReviewPayload & {
  sourceFileHash: string;
  reviewToken: string;
  decisions: ImportDecision[];
};

export type AssetType = "STOCK" | "BOND";

export type MarketValuationUnavailable = {
  status: "UNAVAILABLE";
  reason: "NO_APPROVED_MARKET_PRICE_SOURCE";
  source: null;
  marketPrice: null;
  marketValue: null;
  unrealizedGain: null;
  unrealizedReturn: null;
  marketWeight: null;
  provider: null;
  asOf: null;
};

export type MarketValuationAvailable = {
  status: "AVAILABLE";
  reason: null;
  source: "USER_SUPPLIED";
  marketPrice: Money;
  marketValue: Money;
  unrealizedGain: Money;
  unrealizedReturn: string | null;
  marketWeight: string | null;
  provider: null;
  asOf: string;
};

export type MarketValuation =
  | MarketValuationUnavailable
  | MarketValuationAvailable;

export type PortfolioPositionProjection = {
  ticker: string;
  assetType: AssetType;
  quantity: string;
  weightedAverageCost: Money;
  acquisitionBasis: Money;
  acquisitionBasisWeight: string | null;
  marketValuation: MarketValuation;
};

export type PortfolioValuationSummary = {
  status: "PARTIAL" | "COMPLETE";
  valuedPositions: number;
  totalOpenPositions: number;
  valuedPositionsMarketValue: Money;
  valuedPositionsAcquisitionBasis: Money;
  totalAcquisitionBasis: Money;
  unrealizedGain: Money;
  cashValue: Money;
  currentPortfolioValue: Money | null;
};

export type PortfolioPositionsProjection = {
  items: PortfolioPositionProjection[];
  totalAcquisitionBasis: Money;
  valuationSummary: PortfolioValuationSummary;
  calculation: {
    methodologyVersion: "portfolio-position-projection-v2-manual-valuation";
    inputsAsOf: string | null;
  };
};

export type PortfolioPositionsRequestOptions = {
  asOfDate?: string;
  signal?: AbortSignal;
};

export type ManualValuationPayload = {
  marketPrice: Money;
  asOfDate: string;
};

export type ManualValuationRequestOptions = {
  signal?: AbortSignal;
  commandId: string;
  fence: string;
};
export type ValuationCommandState = { assetId: string; fence: string; legacyCutoverId: string | null };
export type ValuationCommandReceipt = {
  status: "UNKNOWN" | "COMMITTED" | "CANCELLED" | "FENCED";
  commandId: string; method?: "PUT" | "DELETE"; intentHash?: string; baseFence?: string;
  advancedRevision: string | null; terminalAt: string | null; replayAvailable: boolean;
};
function valuationPath(portfolioId: string, ticker: string) {
  return `/api/v1/portfolios/${encodeURIComponent(portfolioId)}/valuations/${encodeURIComponent(ticker)}`;
}
export function getValuationCommandState(portfolioId: string, ticker: string, auth: AuthenticatedRequest) {
  return protectedRead<ValuationCommandState>(valuationPath(portfolioId,ticker)+"/command-state",auth,undefined,valuationState);
}
export function getValuationCommandStatus(portfolioId: string, ticker: string, commandId: string, auth: AuthenticatedRequest) {
  return protectedRead<ValuationCommandReceipt>(valuationPath(portfolioId,ticker)+`/commands/${encodeURIComponent(commandId)}`,auth,undefined,receiptFor(commandId));
}
export function cancelValuationCommand(portfolioId: string, ticker: string, command: { commandId: string; method: "PUT" | "DELETE"; baseFence: string; intentHash: string }, auth: AuthenticatedRequest) {
  return protectedCommand<ValuationCommandReceipt>(valuationPath(portfolioId,ticker)+`/commands/${encodeURIComponent(command.commandId)}/cancel`, auth, {
    method: "POST", headers: bearerHeaders(auth.accessToken), body: JSON.stringify({method: command.method, baseFence: command.baseFence, intentHash: command.intentHash}),
  }, receiptFor(command.commandId, command));
}
function valuationHeaders(auth: AuthenticatedRequest, options: ManualValuationRequestOptions) {
  return { ...bearerHeaders(auth.accessToken), "Idempotency-Key": options.commandId, "X-OpenInvest-Valuation-Fence": options.fence };
}

export type PortfolioCashFlowTotals = {
  deposits: Money;
  withdrawals: Money;
  buyOutflows: Money;
  sellInflows: Money;
  dividendsGross: Money;
  couponsGross: Money;
  fees: Money;
  taxes: Money;
  netExternalFlow: Money;
  netInvestmentIncome: Money;
  netCashFlow: Money;
};

export type PortfolioCashFlowPeriod = {
  month: string;
  totals: PortfolioCashFlowTotals;
};

export type PortfolioCashFlowProjection = {
  portfolioId: string;
  fromDate: string | null;
  toDate: string | null;
  totals: PortfolioCashFlowTotals;
  periods: PortfolioCashFlowPeriod[];
  calculation: {
    methodologyVersion: "portfolio-cash-flow-income-v1";
    inputsAsOf: string | null;
  };
};

export type PortfolioCashFlowRequestOptions = {
  fromDate?: string;
  toDate?: string;
  signal?: AbortSignal;
};

export type PortfolioReturnUnavailableReason =
  | "INCOMPLETE_VALUATION"
  | "NO_EXTERNAL_CONTRIBUTIONS"
  | "INSUFFICIENT_DATE_SPAN"
  | "NO_SIGN_CHANGE"
  | "NON_POSITIVE_TERMINAL_VALUE"
  | "AMBIGUOUS_MULTIPLE_ROOTS"
  | "NUMERICAL_SOLUTION_FAILED";

export type PortfolioReturnCashFlow = {
  date: string;
  amount: string;
};

type PortfolioReturnBase = {
  portfolioId: string;
  asOfDate: string;
  externalCashFlows: PortfolioReturnCashFlow[];
  calculation: {
    methodologyVersion: "portfolio-xirr-v1";
    dayCountConvention: "ACT/365";
  };
};

export type PortfolioReturnAvailable = PortfolioReturnBase & {
  status: "AVAILABLE";
  reason: null;
  xirr: string;
  terminalPortfolioValue: Money;
};

export type PortfolioReturnUnavailable = PortfolioReturnBase & {
  status: "UNAVAILABLE";
  reason: PortfolioReturnUnavailableReason;
  xirr: null;
  terminalPortfolioValue: Money | null;
};

export type PortfolioReturnProjection =
  | PortfolioReturnAvailable
  | PortfolioReturnUnavailable;

export type PortfolioReturnRequestOptions = {
  asOfDate: string;
  signal?: AbortSignal;
};

export type AssetSummary = {
  ticker: string;
  name: string;
  assetType: AssetType;
  currency: "RUB";
  lotSize: string;
  lastPrice: Money | null;
};

type AssetStatus = "ACTIVE" | "INACTIVE" | "MATURED";

type SourceReference = {
  code: string;
  observedAt: string;
};

type AssetBase = AssetSummary & {
  market: "MOEX";
  status: AssetStatus;
  priceAsOf: string | null;
  source: SourceReference;
};

export type StockAsset = AssetBase & {
  assetType: "STOCK";
  stock: {
    sector: string;
    isin: string;
  };
};

export type BondAsset = AssetBase & {
  assetType: "BOND";
  bond: {
    isin: string;
    faceValue: Money;
    maturityDate: string;
    couponType: "FIXED" | "FLOATING" | "ZERO";
    couponRate?: string | null;
  };
};

export type Asset = StockAsset | BondAsset;

export type CorporateActionKind = "DIVIDEND" | "COUPON";

export type CorporateActionStatus =
  | "ANNOUNCED"
  | "CONFIRMED"
  | "PAID"
  | "CANCELLED";

export type CorporateActionMoney = {
  amount: string;
  currency: string;
};

export type CorporateActionEvent = {
  eventId: string;
  instrumentId: string;
  kind: CorporateActionKind;
  status: CorporateActionStatus;
  recordDate: string | null;
  paymentDate: string | null;
  amountPerUnit: CorporateActionMoney | null;
  supersedesEventId: string | null;
  asOf: string;
  retrievedAt: string;
  provenance: {
    provider: string;
  };
};

export type CorporateActionCalendarEntry = {
  effectiveDate: string;
  event: CorporateActionEvent;
};

export type CorporateActionHeatmapBucket = {
  date: string;
  totalCount: number;
  dividendCount: number;
  couponCount: number;
  announcedCount: number;
  confirmedCount: number;
  paidCount: number;
  cancelledCount: number;
};

export type CorporateActionProjection = {
  calendar: CorporateActionCalendarEntry[];
  heatmap: CorporateActionHeatmapBucket[];
  coverage: {
    inputMode: "PROVIDER";
    instrumentIds: string[];
    from: string;
    to: string;
  };
};

export type CorporateActionProjectionParams = {
  instrumentIds: string[];
  from: string;
  to: string;
  signal?: AbortSignal;
};

export type DividendCalculationPayload = {
  ticker: string;
  quantity: string;
  dividendPerUnit: Money;
  positionCost?: Money | null;
};

export type DividendCalculation = {
  ticker: string;
  quantity: string;
  dividendPerUnit: Money;
  grossDividend: Money;
  positionCost: Money | null;
  grossYield: string | null;
  taxIncluded: false;
  methodologyVersion: string;
};

export type DividendCalculationRequestOptions = {
  idempotencyKey: string;
  signal?: AbortSignal;
};

export type AssetSearchParams = {
  query: string;
  assetType?: AssetType;
  cursor?: string;
  limit?: number;
  signal?: AbortSignal;
};

export type Pagination = {
  nextCursor: string | null;
  hasMore: boolean;
  limit: number;
};

export type ListPageRequest = {
  cursor?: string;
  limit?: number;
};

type BaseResponse<T> = {
  data: T;
  meta: {
    requestId: string;
    traceId: string;
    generatedAt: string;
  };
};

export type ListData<T> = {
  items: T[];
  pagination: Pagination;
};

type ApiErrorResponse = {
  error?: {
    code?: string;
    message?: string;
  };
};

export type ApiFailureKind =
  | "NETWORK"
  | "CANCELLED"
  | "TIMEOUT"
  | "INVALID_RESPONSE"
  | "REQUEST_SETUP"
  | "AUTHENTICATION"
  | "AUTHORIZATION"
  | "VALIDATION"
  | "CONFLICT"
  | "RATE_LIMITED"
  | "SERVER"
  | "HTTP";

export type ApiResult<T> =
  | { ok: true; data: T; requestId: string; traceId?: string }
  | {
      ok: false;
      message: string;
      status?: number;
      code?: string;
      requestId?: string;
      traceId?: string;
      retryAfterSeconds?: number;
      failureKind?: ApiFailureKind;
      completion?: "REJECTED" | "UNKNOWN";
    };

export type AuthenticatedRequest = {
  accessToken: string;
  readSignal?: AbortSignal;
  captureAccess?: (presentedToken: string) => import("../../features/auth/access-recovery").AccessLease | null;
};

export type IdempotentAuthenticatedRequest = AuthenticatedRequest & {
  idempotencyKey?: string;
};

export type CSRFAuthenticatedRequest = AuthenticatedRequest & {
  csrfToken: string;
};

const DEFAULT_API_BASE_URL = "http://localhost:8080";

export function openInvestApiBaseUrl() {
  // The existing callers already include /api/v1. Demo build must use same-origin.
  // Build identity and conflicting env settings are checked by next.config.ts.
  if (process.env.NEXT_PUBLIC_OPENINVEST_DEMO_BUILD === "1") return "";
  return (
    process.env.NEXT_PUBLIC_OPENINVEST_API_BASE_URL ?? DEFAULT_API_BASE_URL
  ).replace(/\/$/, "");
}

export async function register(
  payload: RegisterPayload
): Promise<ApiResult<RegistrationAcknowledgment>> {
  return request<RegistrationAcknowledgment>("/api/v1/auth/register", {
    method: "POST",
    body: JSON.stringify(payload),
    credentials: "include",
  }, registration);
}

export async function login(
  payload: LoginPayload
): Promise<ApiResult<AuthData>> {
  return request<AuthData>("/api/v1/auth/login", {
    method: "POST",
    body: JSON.stringify(payload),
    credentials: "include",
  }, authData);
}

export async function bootstrapSession(): Promise<ApiResult<AuthData>> {
  return request<AuthData>("/api/v1/auth/bootstrap", {
    method: "POST",
    headers: {
      "X-OpenInvest-Bootstrap": "1",
    },
    credentials: "include",
  }, authData);
}

export async function refreshSession(
  csrfToken: string
): Promise<ApiResult<AuthSession>> {
  return request<AuthSession>("/api/v1/auth/refresh", {
    method: "POST",
    headers: csrfHeaders(csrfToken),
    credentials: "include",
  }, authSession);
}

export async function logout(
  payload: LogoutPayload,
  csrfToken: string
): Promise<ApiResult<{ revoked: boolean }>> {
  return request<{ revoked: boolean }>("/api/v1/auth/logout", {
    method: "POST",
    headers: csrfHeaders(csrfToken),
    body: JSON.stringify(payload),
    credentials: "include",
  }, logoutResult);
}

export async function listPortfolios(
  auth: AuthenticatedRequest,
  page: ListPageRequest = {}
): Promise<ApiResult<ListData<Portfolio>>> {
  return protectedRead<ListData<Portfolio>>(
    `/api/v1/portfolios${listPageQuery(page)}`,
    auth,
    undefined, listOf(portfolio));
}

export async function createPortfolio(
  payload: CreatePortfolioPayload,
  auth: IdempotentAuthenticatedRequest
): Promise<ApiResult<Portfolio>> {
  const invalidKey = missingIdempotencyKey<Portfolio>(auth.idempotencyKey);
  if (invalidKey) return invalidKey;
  return protectedCommand<Portfolio>("/api/v1/portfolios", auth, {
    method: "POST",
    headers: {
      ...idempotentHeaders(auth.idempotencyKey),
      ...bearerHeaders(auth.accessToken),
    },
    body: JSON.stringify(payload),
  }, portfolio);
}

export async function getPortfolio(
  portfolioId: string,
  auth: AuthenticatedRequest
): Promise<ApiResult<Portfolio>> {
  return protectedRead<Portfolio>(
    `/api/v1/portfolios/${encodeURIComponent(portfolioId)}`,
    auth,
    undefined, portfolio);
}

export async function getPortfolioSummary(
  portfolioId: string,
  auth: AuthenticatedRequest
): Promise<ApiResult<PortfolioSummary>> {
  return protectedRead<PortfolioSummary>(
    `/api/v1/portfolios/${encodeURIComponent(portfolioId)}/summary`,
    auth,
    undefined,
    portfolioSummary
  );
}

export async function getPortfolioPositions(
  portfolioId: string,
  auth: AuthenticatedRequest,
  options: PortfolioPositionsRequestOptions = {}
): Promise<ApiResult<PortfolioPositionsProjection>> {
  const searchParams = new URLSearchParams();
  if (options.asOfDate) {
    searchParams.set("asOfDate", options.asOfDate);
  }
  const query = searchParams.toString();
  return protectedRead<PortfolioPositionsProjection>(
    `/api/v1/portfolios/${encodeURIComponent(portfolioId)}/positions${
      query === "" ? "" : `?${query}`
    }`,
    auth,
    options.signal,
    positionsProjection
  );
}

export async function getPortfolioReturns(
  portfolioId: string,
  auth: AuthenticatedRequest,
  options: PortfolioReturnRequestOptions
): Promise<ApiResult<PortfolioReturnProjection>> {
  const searchParams = new URLSearchParams({ asOfDate: options.asOfDate });
  return protectedRead<PortfolioReturnProjection>(
    `/api/v1/portfolios/${encodeURIComponent(
      portfolioId
    )}/returns?${searchParams.toString()}`,
    auth,
    options.signal, portfolioReturn);
}

export async function upsertManualValuation(
  portfolioId: string,
  ticker: string,
  payload: ManualValuationPayload,
  auth: AuthenticatedRequest,
  options: ManualValuationRequestOptions
): Promise<ApiResult<PortfolioPositionsProjection>> {
  return protectedCommand<PortfolioPositionsProjection>(
    `/api/v1/portfolios/${encodeURIComponent(
      portfolioId
    )}/valuations/${encodeURIComponent(ticker)}`,
    auth,
    {
      method: "PUT",
      headers: valuationHeaders(auth, options),
      body: JSON.stringify(payload),
      signal: options.signal,
    },
    positionsProjection
  );
}

export async function clearManualValuation(
  portfolioId: string,
  ticker: string,
  auth: AuthenticatedRequest,
  options: ManualValuationRequestOptions
): Promise<ApiResult<PortfolioPositionsProjection>> {
  return protectedCommand<PortfolioPositionsProjection>(
    `/api/v1/portfolios/${encodeURIComponent(
      portfolioId
    )}/valuations/${encodeURIComponent(ticker)}`,
    auth,
    {
      method: "DELETE",
      headers: valuationHeaders(auth, options),
      signal: options.signal,
    },
    positionsProjection
  );
}

export async function getPortfolioCashFlow(
  portfolioId: string,
  auth: AuthenticatedRequest,
  options: PortfolioCashFlowRequestOptions = {}
): Promise<ApiResult<PortfolioCashFlowProjection>> {
  const searchParams = new URLSearchParams();
  if (options.fromDate) searchParams.set("fromDate", options.fromDate);
  if (options.toDate) searchParams.set("toDate", options.toDate);
  const query = searchParams.toString();
  return protectedRead<PortfolioCashFlowProjection>(
    `/api/v1/portfolios/${encodeURIComponent(portfolioId)}/cash-flow${
      query === "" ? "" : `?${query}`
    }`,
    auth,
    options.signal, cashFlow);
}

export async function listTransactions(
  portfolioId: string,
  auth: AuthenticatedRequest,
  page: ListPageRequest = {}
): Promise<ApiResult<ListData<Transaction>>> {
  return protectedRead<ListData<Transaction>>(
    `/api/v1/portfolios/${encodeURIComponent(
      portfolioId
    )}/transactions${listPageQuery(page)}`,
    auth,
    undefined, listOf(transaction));
}

export async function appendTransaction(
  portfolioId: string,
  payload: CreateTransactionPayload,
  auth: IdempotentAuthenticatedRequest
): Promise<ApiResult<Transaction>> {
  const invalidKey = missingIdempotencyKey<Transaction>(auth.idempotencyKey);
  if (invalidKey) return invalidKey;
  return protectedCommand<Transaction>(
    `/api/v1/portfolios/${encodeURIComponent(portfolioId)}/transactions`,
    auth,
    {
      method: "POST",
      headers: {
        ...idempotentHeaders(auth.idempotencyKey),
        ...bearerHeaders(auth.accessToken),
      },
      body: JSON.stringify(payload),
    }, transaction);
}

export async function correctTransaction(
  portfolioId: string,
  transactionId: string,
  payload: CorrectTransactionPayload,
  auth: IdempotentAuthenticatedRequest
): Promise<ApiResult<Transaction>> {
  const invalidKey = missingIdempotencyKey<Transaction>(auth.idempotencyKey);
  if (invalidKey) return invalidKey;
  return protectedCommand<Transaction>(
    `/api/v1/portfolios/${encodeURIComponent(
      portfolioId
    )}/transactions/${encodeURIComponent(transactionId)}`,
    auth,
    {
      method: "PATCH",
      headers: {
        ...idempotentHeaders(auth.idempotencyKey),
        ...bearerHeaders(auth.accessToken),
      },
      body: JSON.stringify(payload),
    }, transaction);
}

export async function reverseTransaction(
  portfolioId: string,
  transactionId: string,
  payload: ReverseTransactionPayload,
  auth: IdempotentAuthenticatedRequest
): Promise<ApiResult<TransactionReversal>> {
  const invalidKey = missingIdempotencyKey<TransactionReversal>(
    auth.idempotencyKey
  );
  if (invalidKey) return invalidKey;
  return protectedCommand<TransactionReversal>(
    `/api/v1/portfolios/${encodeURIComponent(
      portfolioId
    )}/transactions/${encodeURIComponent(transactionId)}`,
    auth,
    {
      method: "DELETE",
      headers: {
        ...idempotentHeaders(auth.idempotencyKey),
        ...bearerHeaders(auth.accessToken),
      },
      body: JSON.stringify(payload),
    }, transactionReversal);
}

export async function reviewPortfolioImport(
  portfolioId: string,
  payload: ImportReviewPayload,
  auth: AuthenticatedRequest
): Promise<ApiResult<ImportReviewResult>> {
  return protectedCommand<ImportReviewResult>(
    `/api/v1/portfolios/${encodeURIComponent(portfolioId)}/imports/review`,
    auth,
    {
      method: "POST",
      headers: bearerHeaders(auth.accessToken),
      body: JSON.stringify(payload),
    }, importReview);
}

export async function appendReviewedPortfolioImport(
  portfolioId: string,
  payload: ImportAppendPayload,
  auth: IdempotentAuthenticatedRequest
): Promise<ApiResult<ImportAppendResult>> {
  const invalidKey = missingIdempotencyKey<ImportAppendResult>(
    auth.idempotencyKey
  );
  if (invalidKey) return invalidKey;
  return protectedCommand<ImportAppendResult>(
    `/api/v1/portfolios/${encodeURIComponent(portfolioId)}/imports/append`,
    auth,
    {
      method: "POST",
      headers: {
        ...idempotentHeaders(auth.idempotencyKey),
        ...bearerHeaders(auth.accessToken),
      },
      body: JSON.stringify(payload),
    }, importAppend);
}

export async function searchAssets(
  params: AssetSearchParams
): Promise<ApiResult<ListData<AssetSummary>>> {
  const searchParams = new URLSearchParams({ query: params.query });
  if (params.assetType) {
    searchParams.set("assetType", params.assetType);
  }
  if (params.cursor) {
    searchParams.set("cursor", params.cursor);
  }
  if (params.limit) {
    searchParams.set("limit", String(params.limit));
  }
  return request<ListData<AssetSummary>>(
    `/api/v1/assets/search?${searchParams.toString()}`,
    {
      credentials: "omit",
      signal: params.signal,
    }, listOf(assetSummary));
}

export async function getAsset(
  ticker: string,
  signal?: AbortSignal
): Promise<ApiResult<Asset>> {
  return request<Asset>(`/api/v1/assets/${encodeURIComponent(ticker)}`, {
    credentials: "omit",
    signal,
  }, asset);
}

export async function getCorporateActionProjection(
  params: CorporateActionProjectionParams
): Promise<ApiResult<CorporateActionProjection>> {
  const searchParams = new URLSearchParams();
  searchParams.set("instrumentId", params.instrumentIds.join(","));
  searchParams.set("from", params.from);
  searchParams.set("to", params.to);
  return request<CorporateActionProjection>(
    `/api/v1/corporate-actions/projection?${searchParams.toString()}`,
    {
      credentials: "omit",
      signal: params.signal,
    }, corporateActions);
}

export async function calculateDividend(
  payload: DividendCalculationPayload,
  options: DividendCalculationRequestOptions
): Promise<ApiResult<DividendCalculation>> {
  const invalidKey = missingIdempotencyKey<DividendCalculation>(
    options.idempotencyKey
  );
  if (invalidKey) return invalidKey;
  // Bind the exact serialized request, not a mutable caller-owned object.
  const body = JSON.stringify(payload);
  const requested: DividendCalculationPayload = JSON.parse(body);
  return request<DividendCalculation>("/api/v1/dividends/calculate", {
    method: "POST",
    headers: idempotentHeaders(options.idempotencyKey),
    body,
    credentials: "omit",
    signal: options.signal,
  }, (value): value is DividendCalculation => dividend(value) && matchesDividendInputs(value, requested));
}

// The Go decimal wire grammar is NUMERIC(28,8). Compare canonical strings;
// no conversion to binary floating point and no client financial calculation.
function sameWireDecimal(left: string, right: string): boolean {
  const canonical = (value: string): string | undefined => {
    if (typeof value !== "string" || !/^-?(0|[1-9][0-9]{0,19})(\.[0-9]{1,8})?$/.test(value)) return undefined;
    const [whole, fraction = ""] = value.split(".");
    const normalized = fraction.replace(/0+$/, "");
    return (whole === "-0" && !normalized ? "0" : whole) + (normalized ? `.${normalized}` : "");
  };
  const expected = canonical(right);
  return expected !== undefined && canonical(left) === expected;
}

function matchesDividendInputs(value: DividendCalculation, requested: DividendCalculationPayload): boolean {
  const sameMoney = (left: Money, right: Money) =>
    left.currency === right.currency && sameWireDecimal(left.amount, right.amount);
  return value.ticker === requested.ticker && sameWireDecimal(value.quantity, requested.quantity) &&
    sameMoney(value.dividendPerUnit, requested.dividendPerUnit) &&
    (requested.positionCost == null ? value.positionCost === null :
      value.positionCost !== null && sameMoney(value.positionCost, requested.positionCost));
}

// Authorize before the first dispatch, never replay an already sent command.
// A failed bootstrap cannot make an unsent financial command ambiguous.
async function protectedCommand<T>(
  path: string,
  auth: AuthenticatedRequest,
  init: RequestInit & { headers: Record<string, string> },
  validate: ResponseValidator<T>
): Promise<ApiResult<T>> {
  if (!auth.captureAccess) return request<T>(path, init, validate);

  const lease = auth.captureAccess(auth.accessToken);
  const cancelledBeforeDispatch = (): ApiResult<T> | null => {
    if (!init.signal?.aborted) return null;
    const failureKind = transportFailureKind(init.signal.reason, init.signal);
    return {
      ok: false,
      failureKind,
      completion: "REJECTED",
      message: failureKind === "TIMEOUT" ? "The request timed out before dispatch." : "The request was cancelled before dispatch.",
    };
  };
  const staleBeforeDispatch = (): ApiResult<T> => ({
    ok: false,
    failureKind: "REQUEST_SETUP",
    completion: "REJECTED",
    message: "The active session changed. Request was not sent.",
  });
  const cancelled = cancelledBeforeDispatch();
  if (cancelled) return cancelled;
  if (!lease || !lease.isCurrent()) return staleBeforeDispatch();

  const authorized = await lease.authorize();
  const cancelledAfterRecovery = cancelledBeforeDispatch();
  if (cancelledAfterRecovery) return cancelledAfterRecovery;
  if (!authorized.ok) return { ...authorized, completion: "REJECTED" };
  if (!lease.isCurrent()) return staleBeforeDispatch();

  // Preserve the original serialized payload, method, signal and key.
  // Change only the bearer and make exactly one transport attempt.
  const result = await request<T>(path, {
    ...init,
    headers: { ...init.headers, ...bearerHeaders(authorized.accessToken) },
  }, validate);
  if (!lease.isCurrent()) {
    // The old command may have committed. Never publish its result into a
    // different session, never claim it was unsent, and never replay it.
    return {
      ok: false,
      failureKind: "REQUEST_SETUP",
      completion: "UNKNOWN",
      requestId: result.requestId,
      traceId: result.traceId,
      message: "The active session changed after dispatch. Verify the operation in the original account before retrying.",
    };
  }
  return result;
}

// Recovery for explicitly selected read endpoints may retry once.
// Financial commands use the separate non-replaying protectedCommand path.
async function protectedRead<T>(
  path: string,
  auth: AuthenticatedRequest,
  signal: AbortSignal | undefined,
  validate: ResponseValidator<T>
): Promise<ApiResult<T>> {
  signal = signal ?? auth.readSignal;
  const send = (token: string) =>
    request<T>(path, { headers: bearerHeaders(token), signal }, validate);
  if (!auth.captureAccess) return send(auth.accessToken);

  const lease = auth.captureAccess(auth.accessToken);
  const stale = (): ApiResult<T> => ({
    ok: false,
    failureKind: "REQUEST_SETUP",
    message: "The active session changed. Discard this request.",
  });
  const cancellation = (): ApiResult<T> | null => {
    if (!signal?.aborted) return null;
    const failureKind = transportFailureKind(signal.reason, signal);
    return {
      ok: false,
      failureKind,
      message: failureKind === "TIMEOUT" ? "The request timed out." : "The request was cancelled.",
    };
  };
  const stopped = (): ApiResult<T> | null =>
    cancellation() ?? (!lease?.isCurrent() ? stale() : null);

  const before = stopped();
  if (before) return before;
  if (!lease) return stale();

  const authorized = await lease.authorize();
  const cancelled = cancellation();
  if (cancelled) return cancelled;
  // A validated bootstrap rejection may clear the session; retain its error.
  if (!authorized.ok) return { ...authorized, completion: undefined };
  const afterAuthorization = stopped();
  if (afterAuthorization) return afterAuthorization;

  const result = await send(authorized.accessToken);
  const afterRead = stopped();
  if (afterRead) return afterRead;
  // A read may consume at most one retry, including authentication recovery.
  // Never retry writes, malformed errors, or unbounded server delays.
  if (!result.ok && result.status === 429 && result.failureKind === "RATE_LIMITED" &&
      result.code === "RATE_LIMITED" && typeof result.retryAfterSeconds === "number" &&
      Number.isSafeInteger(result.retryAfterSeconds) && result.retryAfterSeconds >= 0 &&
      result.retryAfterSeconds <= 3) {
    await waitForReadRetry(result.retryAfterSeconds * 1000, signal);
    const afterWait = stopped();
    if (afterWait) return afterWait;
    const current = await lease.authorize();
    const afterRenewal = cancellation();
    if (afterRenewal) return afterRenewal;
    if (!current.ok) return { ...current, completion: undefined };
    const beforeRetry = stopped();
    if (beforeRetry) return beforeRetry;
    const retry = await send(current.accessToken);
    return stopped() ?? retry;
  }
  if (result.ok || result.status !== 401 ||
      result.failureKind !== "AUTHENTICATION" || result.code !== "UNAUTHORIZED") {
    return result;
  }

  const renewed = await lease.authorize(authorized.accessToken);
  const cancelledRetry = cancellation();
  if (cancelledRetry) return cancelledRetry;
  if (!renewed.ok) return { ...renewed, completion: undefined };
  const beforeRetry = stopped();
  if (beforeRetry) return beforeRetry;
  if (renewed.accessToken === authorized.accessToken) return result;

  // At most one retry, and never with the rejected bearer.
  const retry = await send(renewed.accessToken);
  return stopped() ?? retry;
}

// Resolve on cancellation as well as timeout; the caller checks its lease
// and signal again before sending anything. No timer survives cancellation.
function waitForReadRetry(milliseconds: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) { resolve(); return; }
    const finish = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, milliseconds);
    signal?.addEventListener("abort", finish, { once: true });
    if (signal?.aborted) finish();
  });
}

async function request<T>(
  path: string,
  init: RequestInit,
  validate: ResponseValidator<T>
): Promise<ApiResult<T>> {
  const mutation =
    init.method !== undefined &&
    !["GET", "HEAD", "OPTIONS"].includes(init.method.toUpperCase());
  let response: Response;
  try {
    response = await fetch(`${openInvestApiBaseUrl()}${path}`, {
      ...init,
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        ...init.headers,
      },
      cache: "no-store",
    });
  } catch (error) {
    const failureKind = transportFailureKind(error, init.signal);
    return {
      ok: false,
      failureKind,
      completion: mutation ? "UNKNOWN" : undefined,
      message:
        failureKind === "CANCELLED"
          ? "The request was cancelled."
          : failureKind === "TIMEOUT"
          ? "The request timed out. Its outcome could not be confirmed."
          : "OpenInvest is temporarily unavailable. Please try again.",
    };
  }

  const status = response.status;
  const retryAfterSeconds = parseRetryAfterSeconds(
    response.headers.get("Retry-After")
  );
  const headerRequestId = response.headers.get("X-Request-ID") ?? undefined;
  const headerTraceId = response.headers.get("X-Trace-ID") ?? undefined;
  const incomplete = (
    message = "OpenInvest returned an unexpected response. Please try again."
  ): ApiResult<T> => ({
    ok: false,
    message,
    status,
    failureKind: "INVALID_RESPONSE",
    completion: mutation ? "UNKNOWN" : undefined,
    requestId: headerRequestId,
    traceId: headerTraceId,
    retryAfterSeconds,
  });

  const contentType = response.headers.get("Content-Type") ?? "";
  if (
    !/^application\/(?:[a-zA-Z0-9.-]+\+)?json(?:\s*;|\s*$)/i.test(contentType)
  ) {
    return incomplete();
  }

  let responseText: string;
  try {
    responseText = await response.text();
  } catch (error) {
    const failureKind = transportFailureKind(error, init.signal);
    return {
      ok: false,
      message:
        failureKind === "CANCELLED"
          ? "The request was cancelled."
          : failureKind === "TIMEOUT"
          ? "The request timed out. Its outcome could not be confirmed."
          : "The response was interrupted. The request outcome could not be confirmed.",
      status,
      requestId: headerRequestId,
      traceId: headerTraceId,
      retryAfterSeconds,
      failureKind,
      completion: mutation ? "UNKNOWN" : undefined,
    };
  }
  let payload: unknown;
  try {
    payload = JSON.parse(responseText) as unknown;
  } catch {
    return incomplete();
  }

  if (!isResponseRecord(payload) || !isResponseMeta(payload.meta) ||
      (headerRequestId !== undefined && headerRequestId.toLowerCase() !== payload.meta.requestId.toLowerCase()) ||
      (headerTraceId !== undefined && headerTraceId !== payload.meta.traceId) ||
      Object.keys(payload).some(key => key !== "meta" && key !== (response.ok ? "data" : "error"))) {
    return incomplete();
  }
  const requestId = payload.meta.requestId;
  const traceId = payload.meta.traceId;
  if (!response.ok) {
    if (
      !isResponseRecord(payload.error) ||
      typeof payload.error.code !== "string" ||
      !/^[A-Z][A-Z0-9_]*$/.test(payload.error.code) ||
      typeof payload.error.message !== "string" ||
      !Array.isArray(payload.error.details) ||
      Object.keys(payload.error).some(key => !["code", "message", "details"].includes(key)) ||
      !payload.error.details.every(detail => isResponseRecord(detail) &&
        Object.keys(detail).every(key => ["field", "code", "message"].includes(key)) &&
        (detail.field === undefined || detail.field === null || typeof detail.field === "string") &&
        typeof detail.code === "string" && /^[A-Z][A-Z0-9_]*$/.test(detail.code) && typeof detail.message === "string")
    ) {
      return incomplete();
    }
    return {
      ok: false,
      status,
      code: payload.error.code,
      requestId,
      traceId,
      retryAfterSeconds,
      failureKind: httpFailureKind(status, payload.error.code),
      completion: mutation
        ? status >= 500 || payload.error.code === "IDEMPOTENCY_IN_FLIGHT"
          ? "UNKNOWN"
          : "REJECTED"
        : undefined,
      message: httpErrorMessage(payload.error.code, status, path),
    };
  }
  if (status !== expectedSuccessStatus(path, init.method) || !validate(payload.data) || !matchesResponseScope(path, init.method, payload.data)) {
    return {
      ...incomplete(mutation ? "The response was interrupted. The request outcome could not be confirmed." : undefined),
      requestId,
      traceId,
    };
  }
  return { ok: true, data: payload.data, requestId, traceId };
}

/** The current OpenAPI exposes one success status per implemented client operation. */
function expectedSuccessStatus(path: string, method = "GET"): number {
  if (method.toUpperCase() !== "POST") return 200;
  const route = path.split("?", 1)[0];
  if (route === "/api/v1/auth/register" || route === "/api/v1/auth/email/resend") return 202;
  if (route === "/api/v1/portfolios" || /^\/api\/v1\/portfolios\/[^/]+\/(transactions|imports\/append)$/.test(route)) return 201;
  return 200;
}

/** Only bind identifiers that the response contract actually carries. Positions and
 * command-state do not echo portfolioId/ticker; never invent an identity field. */
function matchesResponseScope(path: string, method: string | undefined, value: unknown): boolean {
  if (!isResponseRecord(value)) return false;
  const [route, query = ""] = path.split("?", 2);
  const segments = route.split("/").slice(3).map(decodeURIComponent);
  const sameId = (actual: unknown, expected: string) => typeof actual === "string" && actual.toLowerCase() === expected.toLowerCase();
  if (segments[0] === "portfolios" && segments.length >= 2) {
    const id = segments[1], resource = segments[2];
    if (resource === undefined) return sameId(value.id,id);
    if (["summary", "returns", "cash-flow", "imports"].includes(resource)) {
      if (!sameId(value.portfolioId,id)) return false;
      if (resource === "returns" && value.asOfDate !== new URLSearchParams(query).get("asOfDate")) return false;
      if (resource === "cash-flow") {
        const bounds = new URLSearchParams(query);
        for (const key of ["fromDate", "toDate"] as const) {
          if (bounds.has(key) && value[key] !== bounds.get(key)) return false;
        }
      }
    }
    if (resource === "transactions") {
      if ((method ?? "GET") === "GET") return Array.isArray(value.items) && value.items.every(item => isResponseRecord(item) && sameId(item.portfolioId,id));
      if (method === "DELETE") return sameId(value.transactionId,segments[3]);
      return sameId(value.portfolioId,id) && (method !== "PATCH" || sameId(value.id,segments[3]));
    }
  }
  if (segments[0] === "assets" && segments.length === 2 && segments[1] !== "search") return value.ticker === segments[1].trim().toUpperCase();
  if (route === "/api/v1/corporate-actions/projection") {
    const params = new URLSearchParams(query);
    const requested = (params.get("instrumentId") ?? "").split(",").sort();
    const coverage = value.coverage;
    const from = params.get("from"), to = params.get("to");
    const withinWindow = (date: unknown) => typeof date === "string" && from !== null && to !== null && date >= from && date <= to;
    // The structural decoder has already checked canonical dates and event shape.
    return isResponseRecord(coverage) && Array.isArray(coverage.instrumentIds) &&
      coverage.instrumentIds.length === requested.length &&
      coverage.instrumentIds.every((id, index) => id === requested[index]) &&
      coverage.from === from && coverage.to === to &&
      Array.isArray(value.calendar) && value.calendar.every(item => isResponseRecord(item) &&
        isResponseRecord(item.event) && typeof item.event.instrumentId === "string" &&
        requested.includes(item.event.instrumentId) && withinWindow(item.effectiveDate)) &&
      Array.isArray(value.heatmap) && value.heatmap.every(item => isResponseRecord(item) && withinWindow(item.date));
  }
  return true;
}

function isResponseRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isResponseMeta(
  value: unknown
): value is { requestId: string; traceId: string; generatedAt: string } {
  return (
    isResponseRecord(value) &&
    typeof value.requestId === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      value.requestId
    ) &&
    typeof value.traceId === "string" &&
    /^[a-f0-9]{32}$/.test(value.traceId) &&
    Object.keys(value).every(key => ["requestId", "traceId", "generatedAt"].includes(key)) &&
    timestamp(value.generatedAt)
  );
}

function parseRetryAfterSeconds(value: string | null): number | undefined {
  if (value === null) return undefined;

  if (/^[0-9]+$/.test(value)) {
    const seconds = Number(value);
    return Number.isSafeInteger(seconds) ? seconds : undefined;
  }

  // Accept canonical HTTP dates, not permissive Date.parse inputs.
  if (!/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), [0-9]{2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) [0-9]{4} [0-9]{2}:[0-9]{2}:[0-9]{2} GMT$/.test(value)) {
    return undefined;
  }

  const deadline = Date.parse(value);

  if (!Number.isFinite(deadline) || new Date(deadline).toUTCString() !== value) {
    return undefined;
  }

  return Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
}

function transportFailureKind(
  error: unknown,
  signal: AbortSignal | null | undefined
): ApiFailureKind {
  const name =
    isResponseRecord(error) && typeof error.name === "string" ? error.name : "";
  const abortReason = signal?.reason;
  const reasonName =
    isResponseRecord(abortReason) && typeof abortReason.name === "string"
      ? abortReason.name
      : "";
  if (
    name === "TimeoutError" ||
    (signal?.aborted && reasonName === "TimeoutError")
  )
    return "TIMEOUT";
  if (name === "AbortError" || signal?.aborted) return "CANCELLED";
  return "NETWORK";
}

function httpFailureKind(status: number, code: string): ApiFailureKind {
  if (isGatewayTimeout(code, status)) return "TIMEOUT";
  if (status === 401) return "AUTHENTICATION";
  if (status === 403) return "AUTHORIZATION";
  if (status === 400 || status === 422) return "VALIDATION";
  if (status === 409) return "CONFLICT";
  if (status === 429) return "RATE_LIMITED";
  if (status >= 500) return "SERVER";
  return "HTTP";
}

function idempotentHeaders(idempotencyKey: string | undefined) {
  // Never mint an identity here: retry ownership belongs to the caller's intent journal.
  return { "Idempotency-Key": idempotencyKey ?? "" };
}

function missingIdempotencyKey<T>(
  key: string | undefined
): ApiResult<T> | null {
  if (typeof key === "string" && /^[A-Za-z0-9._:-]{16,128}$/.test(key))
    return null;
  return {
    ok: false,
    code: "CLIENT_IDEMPOTENCY_KEY_REQUIRED",
    failureKind: "REQUEST_SETUP",
    completion: "REJECTED",
    message:
      "A valid request identity is required before submitting this operation.",
  };
}

function listPageQuery(page: ListPageRequest) {
  const searchParams = new URLSearchParams();
  if (page.cursor) {
    searchParams.set("cursor", page.cursor);
  }
  if (page.limit) {
    searchParams.set("limit", String(page.limit));
  }
  const query = searchParams.toString();
  return query === "" ? "" : `?${query}`;
}

function bearerHeaders(accessToken: string) {
  return {
    Authorization: `Bearer ${accessToken}`,
  };
}

function csrfHeaders(csrfToken: string) {
  return {
    "X-CSRF-Token": csrfToken,
  };
}

export async function resendVerification(
  email: string
): Promise<ApiResult<RegistrationAcknowledgment>> {
  return request<RegistrationAcknowledgment>("/api/v1/auth/email/resend", {
    method: "POST",
    body: JSON.stringify({ email }),
    credentials: "omit",
  }, registration);
}
export async function verifyEmailRegistration(
  payload: VerifyEmailPayload
): Promise<ApiResult<{ status: "ACCOUNT_READY" }>> {
  return request<{ status: "ACCOUNT_READY" }>("/api/v1/auth/email/verify", {
    method: "POST",
    body: JSON.stringify(payload),
    credentials: "omit",
  }, accountReady);
}
