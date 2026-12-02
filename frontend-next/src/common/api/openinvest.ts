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
};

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
  });
}

export async function login(
  payload: LoginPayload
): Promise<ApiResult<AuthData>> {
  return request<AuthData>("/api/v1/auth/login", {
    method: "POST",
    body: JSON.stringify(payload),
    credentials: "include",
  });
}

export async function bootstrapSession(): Promise<ApiResult<AuthData>> {
  return request<AuthData>("/api/v1/auth/bootstrap", {
    method: "POST",
    headers: {
      "X-OpenInvest-Bootstrap": "1",
    },
    credentials: "include",
  });
}

export async function refreshSession(
  csrfToken: string
): Promise<ApiResult<AuthSession>> {
  return request<AuthSession>("/api/v1/auth/refresh", {
    method: "POST",
    headers: csrfHeaders(csrfToken),
    credentials: "include",
  });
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
  });
}

export async function listPortfolios(
  auth: AuthenticatedRequest,
  page: ListPageRequest = {}
): Promise<ApiResult<ListData<Portfolio>>> {
  return request<ListData<Portfolio>>(
    `/api/v1/portfolios${listPageQuery(page)}`,
    {
      headers: bearerHeaders(auth.accessToken),
    }
  );
}

export async function createPortfolio(
  payload: CreatePortfolioPayload,
  auth: IdempotentAuthenticatedRequest
): Promise<ApiResult<Portfolio>> {
  const invalidKey = missingIdempotencyKey<Portfolio>(auth.idempotencyKey);
  if (invalidKey) return invalidKey;
  return request<Portfolio>("/api/v1/portfolios", {
    method: "POST",
    headers: {
      ...idempotentHeaders(auth.idempotencyKey),
      ...bearerHeaders(auth.accessToken),
    },
    body: JSON.stringify(payload),
  });
}

export async function getPortfolio(
  portfolioId: string,
  auth: AuthenticatedRequest
): Promise<ApiResult<Portfolio>> {
  return request<Portfolio>(
    `/api/v1/portfolios/${encodeURIComponent(portfolioId)}`,
    {
      headers: bearerHeaders(auth.accessToken),
    }
  );
}

export async function getPortfolioSummary(
  portfolioId: string,
  auth: AuthenticatedRequest
): Promise<ApiResult<PortfolioSummary>> {
  return request<PortfolioSummary>(
    `/api/v1/portfolios/${encodeURIComponent(portfolioId)}/summary`,
    {
      headers: bearerHeaders(auth.accessToken),
    }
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
  return request<PortfolioPositionsProjection>(
    `/api/v1/portfolios/${encodeURIComponent(portfolioId)}/positions${
      query === "" ? "" : `?${query}`
    }`,
    { headers: bearerHeaders(auth.accessToken), signal: options.signal }
  );
}

export async function getPortfolioReturns(
  portfolioId: string,
  auth: AuthenticatedRequest,
  options: PortfolioReturnRequestOptions
): Promise<ApiResult<PortfolioReturnProjection>> {
  const searchParams = new URLSearchParams({ asOfDate: options.asOfDate });
  return request<PortfolioReturnProjection>(
    `/api/v1/portfolios/${encodeURIComponent(
      portfolioId
    )}/returns?${searchParams.toString()}`,
    { headers: bearerHeaders(auth.accessToken), signal: options.signal }
  );
}

export async function upsertManualValuation(
  portfolioId: string,
  ticker: string,
  payload: ManualValuationPayload,
  auth: AuthenticatedRequest,
  options: ManualValuationRequestOptions = {}
): Promise<ApiResult<PortfolioPositionsProjection>> {
  return request<PortfolioPositionsProjection>(
    `/api/v1/portfolios/${encodeURIComponent(
      portfolioId
    )}/valuations/${encodeURIComponent(ticker)}`,
    {
      method: "PUT",
      headers: bearerHeaders(auth.accessToken),
      body: JSON.stringify(payload),
      signal: options.signal,
    }
  );
}

export async function clearManualValuation(
  portfolioId: string,
  ticker: string,
  auth: AuthenticatedRequest,
  options: ManualValuationRequestOptions = {}
): Promise<ApiResult<PortfolioPositionsProjection>> {
  return request<PortfolioPositionsProjection>(
    `/api/v1/portfolios/${encodeURIComponent(
      portfolioId
    )}/valuations/${encodeURIComponent(ticker)}`,
    {
      method: "DELETE",
      headers: bearerHeaders(auth.accessToken),
      signal: options.signal,
    }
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
  return request<PortfolioCashFlowProjection>(
    `/api/v1/portfolios/${encodeURIComponent(portfolioId)}/cash-flow${
      query === "" ? "" : `?${query}`
    }`,
    { headers: bearerHeaders(auth.accessToken), signal: options.signal }
  );
}

export async function listTransactions(
  portfolioId: string,
  auth: AuthenticatedRequest,
  page: ListPageRequest = {}
): Promise<ApiResult<ListData<Transaction>>> {
  return request<ListData<Transaction>>(
    `/api/v1/portfolios/${encodeURIComponent(
      portfolioId
    )}/transactions${listPageQuery(page)}`,
    { headers: bearerHeaders(auth.accessToken) }
  );
}

export async function appendTransaction(
  portfolioId: string,
  payload: CreateTransactionPayload,
  auth: IdempotentAuthenticatedRequest
): Promise<ApiResult<Transaction>> {
  const invalidKey = missingIdempotencyKey<Transaction>(auth.idempotencyKey);
  if (invalidKey) return invalidKey;
  return request<Transaction>(
    `/api/v1/portfolios/${encodeURIComponent(portfolioId)}/transactions`,
    {
      method: "POST",
      headers: {
        ...idempotentHeaders(auth.idempotencyKey),
        ...bearerHeaders(auth.accessToken),
      },
      body: JSON.stringify(payload),
    }
  );
}

export async function correctTransaction(
  portfolioId: string,
  transactionId: string,
  payload: CorrectTransactionPayload,
  auth: IdempotentAuthenticatedRequest
): Promise<ApiResult<Transaction>> {
  const invalidKey = missingIdempotencyKey<Transaction>(auth.idempotencyKey);
  if (invalidKey) return invalidKey;
  return request<Transaction>(
    `/api/v1/portfolios/${encodeURIComponent(
      portfolioId
    )}/transactions/${encodeURIComponent(transactionId)}`,
    {
      method: "PATCH",
      headers: {
        ...idempotentHeaders(auth.idempotencyKey),
        ...bearerHeaders(auth.accessToken),
      },
      body: JSON.stringify(payload),
    }
  );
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
  return request<TransactionReversal>(
    `/api/v1/portfolios/${encodeURIComponent(
      portfolioId
    )}/transactions/${encodeURIComponent(transactionId)}`,
    {
      method: "DELETE",
      headers: {
        ...idempotentHeaders(auth.idempotencyKey),
        ...bearerHeaders(auth.accessToken),
      },
      body: JSON.stringify(payload),
    }
  );
}

export async function reviewPortfolioImport(
  portfolioId: string,
  payload: ImportReviewPayload,
  auth: AuthenticatedRequest
): Promise<ApiResult<ImportReviewResult>> {
  return request<ImportReviewResult>(
    `/api/v1/portfolios/${encodeURIComponent(portfolioId)}/imports/review`,
    {
      method: "POST",
      headers: bearerHeaders(auth.accessToken),
      body: JSON.stringify(payload),
    }
  );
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
  return request<ImportAppendResult>(
    `/api/v1/portfolios/${encodeURIComponent(portfolioId)}/imports/append`,
    {
      method: "POST",
      headers: {
        ...idempotentHeaders(auth.idempotencyKey),
        ...bearerHeaders(auth.accessToken),
      },
      body: JSON.stringify(payload),
    }
  );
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
    }
  );
}

export async function getAsset(
  ticker: string,
  signal?: AbortSignal
): Promise<ApiResult<Asset>> {
  return request<Asset>(`/api/v1/assets/${encodeURIComponent(ticker)}`, {
    credentials: "omit",
    signal,
  });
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
    }
  );
}

export async function calculateDividend(
  payload: DividendCalculationPayload,
  options: DividendCalculationRequestOptions
): Promise<ApiResult<DividendCalculation>> {
  const invalidKey = missingIdempotencyKey<DividendCalculation>(
    options.idempotencyKey
  );
  if (invalidKey) return invalidKey;
  return request<DividendCalculation>("/api/v1/dividends/calculate", {
    method: "POST",
    headers: idempotentHeaders(options.idempotencyKey),
    body: JSON.stringify(payload),
    credentials: "omit",
    signal: options.signal,
  });
}

async function request<T>(
  path: string,
  init: RequestInit = {}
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

  if (!isResponseRecord(payload) || !isResponseMeta(payload.meta)) {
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
      !Array.isArray(payload.error.details)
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
      failureKind: httpFailureKind(status),
      completion: mutation
        ? status >= 500 || payload.error.code === "IDEMPOTENCY_IN_FLIGHT"
          ? "UNKNOWN"
          : "REJECTED"
        : undefined,
      message: payload.error.message,
    };
  }
  if (!("data" in payload) || payload.data === undefined) {
    return incomplete();
  }
  return { ok: true, data: payload.data as T, requestId, traceId };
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
    typeof value.generatedAt === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(
      value.generatedAt
    ) &&
    Number.isFinite(Date.parse(value.generatedAt))
  );
}

function parseRetryAfterSeconds(value: string | null): number | undefined {
  if (value === null || !/^[1-9][0-9]*$/.test(value)) return undefined;
  const seconds = Number(value);
  return Number.isSafeInteger(seconds) ? seconds : undefined;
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

function httpFailureKind(status: number): ApiFailureKind {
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
  });
}
export async function verifyEmailRegistration(
  payload: VerifyEmailPayload
): Promise<ApiResult<{ status: "ACCOUNT_READY" }>> {
  return request<{ status: "ACCOUNT_READY" }>("/api/v1/auth/email/verify", {
    method: "POST",
    body: JSON.stringify(payload),
    credentials: "omit",
  });
}
