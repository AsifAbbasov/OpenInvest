import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const detail = await readFile(
  new URL("../src/features/portfolio/components/PortfolioDetailSlice.tsx", import.meta.url),
  "utf8",
);
const positions = await readFile(
  new URL("../src/features/portfolio/components/PositionsBlock.tsx", import.meta.url),
  "utf8",
);
const api = await readFile(new URL("../src/common/api/openinvest.ts", import.meta.url), "utf8");

test("Stage 3.73 reuses the Stage 3.72 positions endpoint instead of creating frontend financial state", () => {
  assert.match(detail, /getPortfolioPositions\([\s\S]*\{ asOfDate: historicalDate \}/);
  assert.match(api, /export type PortfolioPositionsRequestOptions = \{[\s\S]*asOfDate\?: string/);
  const positionsClient = api.match(
    /export async function getPortfolioPositions\([\s\S]*?\n\}/,
  )?.[0] ?? "";
  assert.match(positionsClient, /\/positions/);
  assert.match(positionsClient, /asOfDate/);
  assert.match(positionsClient, /protectedRead<PortfolioPositionsProjection>\(/);
  assert.match(positionsClient, /,\s*auth,\s*options\.signal,\s*positionsProjection\s*\)/);
  const readClient = api.match(/async function protectedRead<T>\([\s\S]*?\n\}/)?.[0] ?? "";
  assert.match(readClient, /request<T>\(path, \{ headers: bearerHeaders\(token\), signal \}, validate\)/);
  assert.doesNotMatch(detail, /fetch\(|axios|\/time-machine|\/historical-positions/);
  assert.doesNotMatch(detail, /weightedAverageCost\s*[+*\/-]|acquisitionBasis\s*[+*\/-]|reduce\(/);
});

test("Stage 3.73 exposes explicit Current and Historical states without calling Current Today", () => {
  assert.match(positions, />\s*(?:Current|\{t\("Current"\)\})\s*</);
  assert.match(positions, />\s*(?:Historical|\{t\("Historical"\)\})\s*</);
  assert.match(positions, /type="date"/);
  assert.match(positions, /Viewing current positions/);
  assert.match(positions, /Manual prices are user-supplied inputs, not live quotes/);
  // The visible prefix is translated while the requested historical date stays explicit.
  assert.match(positions, /t\("Viewing portfolio as of"\)[\s\S]{0,90}\$\{formatDateForDisplay\(historicalDate, language\)\}/);
  assert.match(positions, /t\("Manual prices are shown only when their price date matches the selected date\."\)/);
  assert.doesNotMatch(positions, />\s*Today\s*</);
  assert.doesNotMatch(positions, /max=\{/);
});

test("Stage 3.73 guards rapid historical switching by generation, principal, portfolio and requested date", () => {
  assert.match(detail, /historicalLoadGuard = useRef<PortfolioLoadGuardState>/);
  assert.match(detail, /startPortfolioLoad\([\s\S]*historicalLoadGuard\.current/);
  assert.match(detail, /historicalLoadIdentity\.current\.principalId === principalAtLoad/);
  assert.match(detail, /historicalLoadIdentity\.current\.portfolioId === portfolioAtLoad/);
  assert.match(detail, /historicalLoadIdentity\.current\.viewKey === viewKeyAtLoad/);
  assert.match(detail, /shouldCommitPortfolioLoad\(historicalLoadGuard\.current, attempt\)/);
  assert.match(detail, /AS_OF:\$\{historicalDate\}/);
  assert.match(detail, /function invalidateHistoricalLoad\(\)[\s\S]*generation: historicalLoadGuard\.current\.generation \+ 1/);
  assert.match(detail, /function showCurrentPositions\(\) \{\s*invalidateHistoricalLoad\(\)/);
  assert.match(detail, /function showHistoricalPositions\(\) \{\s*invalidateHistoricalLoad\(\)/);
  assert.match(detail, /function changeHistoricalDate\(value: string\) \{\s*invalidateHistoricalLoad\(\)/);
});

test("Stage 3.73 has honest loading, date-selection, empty and error states", () => {
  assert.match(positions, /Choose a historical date to reconstruct your positions/);
  assert.match(positions, /t\("Loading portfolio as of"\)[\s\S]{0,50}\$\{formatDateForDisplay\(historicalDate, language\)\}/);
  assert.match(positions, /t\("No open stock or bond positions on"\)[\s\S]{0,50}\$\{formatDateForDisplay\(historicalDate, language\)\}/);
  assert.match(positions, /Positions unavailable/);
  assert.match(positions, /Unavailable values are left unavailable rather than estimated/);
});

test("Stage 3.73 isolates current summary metrics from historical positions", () => {
  assert.match(detail, /summary && positionViewMode === "current"/);
  assert.match(detail, /Historical positions only/);
  assert.match(detail, /Time Machine reconstructs positions for the selected date/);
  assert.match(detail, /Historical market value, cash and\s+performance are not shown when the required data is unavailable/);
});

test("Stage 3.73 preserves market-unavailable semantics in historical mode", () => {
  assert.match(positions, /Market valuation unavailable/);
  assert.doesNotMatch(positions, /marketPrice|marketValue|unrealizedGain|marketWeight/);
  assert.doesNotMatch(positions, /Portfolio value over time|market return|XIRR/);
});

test("Stage 3.73 refreshes selected historical truth after accepted ledger mutation", () => {
  assert.match(detail, /const refreshAfterLedgerMutation = useCallback/);
  assert.match(detail, /Promise\.all\(\[load\(\), loadHistoricalPositions\(\)\]\)/);
  assert.match(detail, /onSaved=\{refreshAfterLedgerMutation\}/);
  assert.match(detail, /onImported=\{refreshAfterLedgerMutation\}/);
});
