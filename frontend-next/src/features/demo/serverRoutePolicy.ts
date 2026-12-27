/** Stage A.3.2 — explicit immutable route registry, pinned to Go routes.go 1e0204569. */
export type PolicyCategory = "ALLOW-R" | "ALLOW-S" | "DENY-F" | "DENY-A" | "DENY-U" | "INTERNAL";
export type RoutePolicy = Readonly<{
  method: string;
  template: string;
  category: PolicyCategory;
  query: readonly string[];
  body: "none" | "login" | "logout";
  auth: "none" | "bearer" | "cookie" | "login";
}>;

// Keep the DENY routes registered: an unknown future route must never inherit an allow.
export const ROUTE_POLICY: readonly RoutePolicy[] = [
  { method:"GET", template:"/api/v1/health", category:"INTERNAL", query:[], body:"none", auth:"none" },
  { method:"GET", template:"/api/v1/ready", category:"INTERNAL", query:[], body:"none", auth:"none" },
  { method:"POST", template:"/api/v1/auth/register", category:"DENY-A", query:[], body:"none", auth:"none" },
  { method:"POST", template:"/api/v1/auth/email/resend", category:"DENY-A", query:[], body:"none", auth:"none" },
  { method:"POST", template:"/api/v1/auth/email/verify", category:"DENY-A", query:[], body:"none", auth:"none" },
  { method:"POST", template:"/api/v1/auth/login", category:"ALLOW-S", query:[], body:"login", auth:"login" },
  { method:"POST", template:"/api/v1/auth/bootstrap", category:"ALLOW-S", query:[], body:"none", auth:"cookie" },
  { method:"POST", template:"/api/v1/auth/refresh", category:"ALLOW-S", query:[], body:"none", auth:"cookie" },
  { method:"POST", template:"/api/v1/auth/logout", category:"ALLOW-S", query:[], body:"logout", auth:"cookie" },
  { method:"GET", template:"/api/v1/assets/search", category:"ALLOW-R", query:["query","assetType","cursor","limit"], body:"none", auth:"none" },
  { method:"GET", template:"/api/v1/assets/:ticker", category:"ALLOW-R", query:[], body:"none", auth:"none" },
  { method:"GET", template:"/api/v1/corporate-actions/projection", category:"DENY-U", query:[], body:"none", auth:"none" },
  { method:"POST", template:"/api/v1/dividends/calculate", category:"DENY-F", query:[], body:"none", auth:"none" },
  { method:"GET", template:"/api/v1/portfolios", category:"ALLOW-R", query:["cursor","limit"], body:"none", auth:"bearer" },
  { method:"POST", template:"/api/v1/portfolios", category:"DENY-F", query:[], body:"none", auth:"bearer" },
  { method:"GET", template:"/api/v1/portfolios/:portfolioId", category:"ALLOW-R", query:[], body:"none", auth:"bearer" },
  { method:"GET", template:"/api/v1/portfolios/:portfolioId/summary", category:"ALLOW-R", query:["asOfDate"], body:"none", auth:"bearer" },
  { method:"GET", template:"/api/v1/portfolios/:portfolioId/positions", category:"ALLOW-R", query:["asOfDate"], body:"none", auth:"bearer" },
  { method:"PUT", template:"/api/v1/portfolios/:portfolioId/valuations/:ticker", category:"DENY-F", query:[], body:"none", auth:"bearer" },
  { method:"DELETE", template:"/api/v1/portfolios/:portfolioId/valuations/:ticker", category:"DENY-F", query:[], body:"none", auth:"bearer" },
  { method:"GET", template:"/api/v1/portfolios/:portfolioId/returns", category:"ALLOW-R", query:["asOfDate"], body:"none", auth:"bearer" },
  { method:"GET", template:"/api/v1/portfolios/:portfolioId/cash-flow", category:"ALLOW-R", query:["fromDate","toDate"], body:"none", auth:"bearer" },
  { method:"GET", template:"/api/v1/portfolios/:portfolioId/transactions", category:"ALLOW-R", query:["transactionType","fromDate","toDate","cursor","limit"], body:"none", auth:"bearer" },
  { method:"POST", template:"/api/v1/portfolios/:portfolioId/transactions", category:"DENY-F", query:[], body:"none", auth:"bearer" },
  { method:"PATCH", template:"/api/v1/portfolios/:portfolioId/transactions/:transactionId", category:"DENY-F", query:[], body:"none", auth:"bearer" },
  { method:"DELETE", template:"/api/v1/portfolios/:portfolioId/transactions/:transactionId", category:"DENY-F", query:[], body:"none", auth:"bearer" },
  { method:"POST", template:"/api/v1/portfolios/:portfolioId/imports/review", category:"DENY-U", query:[], body:"none", auth:"bearer" },
  { method:"POST", template:"/api/v1/portfolios/:portfolioId/imports/append", category:"DENY-F", query:[], body:"none", auth:"bearer" },
  { method:"GET", template:"/api/v1/portfolios/:portfolioId/valuations/:ticker/command-state", category:"DENY-F", query:[], body:"none", auth:"bearer" },
  { method:"GET", template:"/api/v1/portfolios/:portfolioId/valuations/:ticker/commands/:commandId", category:"DENY-F", query:[], body:"none", auth:"bearer" },
  { method:"POST", template:"/api/v1/portfolios/:portfolioId/valuations/:ticker/commands/:commandId/cancel", category:"DENY-F", query:[], body:"none", auth:"bearer" },
] as const;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ticker = /^[A-Za-z0-9]{1,32}$/;

export function matchRegisteredRoute(method: string, path: string): RoutePolicy | null {
  const segments = path.split("/");
  for (const route of ROUTE_POLICY) {
    if (route.method !== method) continue;
    const pattern = route.template.split("/");
    if (pattern.length !== segments.length) continue;
    let matches = true;
    for (let i=0;i<segments.length;i++) {
      const part = pattern[i];
      if (part === ":portfolioId" || part === ":transactionId" || part === ":commandId") {
        if (!uuid.test(segments[i])) matches = false;
      } else if (part === ":ticker") {
        if (!ticker.test(segments[i])) matches = false;
      } else if (part !== segments[i]) matches = false;
      if (!matches) break;
    }
    if (matches) return route;
  }
  return null;
}

export function isForwardable(route: RoutePolicy | null): route is RoutePolicy {
  return route !== null && (route.category === "ALLOW-R" || route.category === "ALLOW-S");
}

export function validateCanonicalPath(rawPath: string): boolean {
  // Every currently approved Go route can be represented as literal ASCII.
  // % is deliberately forbidden *in paths*, including double-encoding tricks.
  if (!rawPath.startsWith("/api/v1/") || rawPath.length > 1024) return false;
  if (!/^\/[A-Za-z0-9_./-]+$/.test(rawPath)) return false;
  if (rawPath.includes("//") || rawPath.includes("\\") || rawPath.endsWith("/")) return false;
  const parts=rawPath.split("/");
  if (parts.some(p=>p==="." || p===".." || p==="" && parts.indexOf(p)!==0)) return false;
  return true;
}

function isoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(d.valueOf()) && d.toISOString().slice(0,10) === value;
}

export function validateQuery(route: RoutePolicy, rawQuery: string): boolean {
  if (rawQuery.length > 1536 || /%(?![a-fA-F0-9]{2})/.test(rawQuery) || /%25/i.test(rawQuery)) return false;
  if (rawQuery === "") return route.template !== "/api/v1/portfolios/:portfolioId/returns" && route.template !== "/api/v1/assets/search";
  const params=new Map<string,string>();
  for (const pair of rawQuery.split("&")) {
    const index=pair.indexOf("=");
    if (index < 1 || pair.indexOf("=", index+1) !== -1) return false;
    const key=pair.slice(0,index);
    if (!route.query.includes(key) || params.has(key) || !/^[A-Za-z][A-Za-z0-9]*$/.test(key)) return false;
    let value: string;
    try { value=decodeURIComponent(pair.slice(index+1).replace(/\+/g," ")); } catch { return false; }
    if (/[\u0000-\u001f\u007f]/.test(value) || value.length>1024) return false;
    params.set(key,value);
  }
  for (const [key,value] of params) {
    if ((key==="asOfDate" || key==="fromDate" || key==="toDate") && !isoDate(value)) return false;
    if (key==="limit" && (!/^[1-9]\d{0,2}$/.test(value) || Number(value)>100)) return false;
    if (key==="cursor" && !/^[A-Za-z0-9._~-]{1,1024}$/.test(value)) return false;
    if (key==="assetType" && !["STOCK","BOND"].includes(value)) return false;
    if (key==="transactionType" && !["BUY","SELL","DIVIDEND","COUPON","FEE","TAX","DEPOSIT","WITHDRAWAL"].includes(value)) return false;
    if (key==="query" && (value.trim()==="" || [...value].length>100)) return false;
  }
  if (params.has("fromDate") && params.has("toDate") && params.get("fromDate")! > params.get("toDate")!) return false;
  if (route.template==="/api/v1/assets/search" && !params.has("query")) return false;
  if (route.template==="/api/v1/portfolios/:portfolioId/returns" && !params.has("asOfDate")) return false;
  return true;
}
