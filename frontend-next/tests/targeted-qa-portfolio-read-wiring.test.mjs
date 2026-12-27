import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
const read = name => readFile(new URL(`../src/features/portfolio/components/${name}.tsx`, import.meta.url), "utf8");
const detail = await read("PortfolioDetailSlice");
const list = await read("PortfolioListSlice");
const auth = /\{ accessToken: attempt\.accessToken, captureAccess, readSignal: controller\.signal \}/;
test("portfolio list supplies the current AuthShell capture function", () => {
  assert.match(list, /const \{ accessToken, principalId, captureAccess, getCurrentAccessToken \} = useAuth\(\)/);
  assert.match(list, new RegExp("listPortfolios\\(" + auth.source));
});
test("all eight detail read callsites supply the current AuthShell capture function", () => {
  assert.match(detail, /const \{ accessToken, principalId, captureAccess, getCurrentAccessToken \} = useAuth\(\)/);
  // Count the actual call expressions, not imports. Summary is covered separately.
  assert.equal((detail.match(/\{ accessToken: attempt\.accessToken, captureAccess, readSignal: controller\.signal \}/g) ?? []).length, 8);
  for (const name of ["getPortfolio", "getPortfolioSummary", "getPortfolioPositions", "getPortfolioCashFlow", "getPortfolioReturns", "listTransactions"]) {
    assert.match(detail, new RegExp(name + "\\(\\s*portfolioId,\\s*" + auth.source));
  }
  assert.match(detail, /listTransactions\(\s*portfolioId,\s*\{ accessToken: attempt\.accessToken, captureAccess, readSignal: controller\.signal \},\s*\{ cursor \}/);
  assert.match(detail, /getPortfolioPositions\(\s*portfolioId,\s*\{ accessToken: attempt\.accessToken, captureAccess, readSignal: controller\.signal \},\s*\{ asOfDate: historicalDate \}/);
});
