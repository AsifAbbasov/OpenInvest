import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
const list = readFileSync(new URL('../src/features/portfolio/components/PortfolioListSlice.tsx', import.meta.url), 'utf8');
const form = readFileSync(new URL('../src/features/portfolio/components/CreatePortfolioForm.tsx', import.meta.url), 'utf8');
test('GK-005 form is available after any successful list read, not only an empty list', () => {
  assert.match(list, /\{result\?\.ok === true \?\s*\(\s*<CreatePortfolioForm\b/);
  assert.match(list, /isFirstPortfolio=\{result\.data\.items\.length === 0\}/);
});
test('GK-005 subsequent portfolio form starts empty and uses a non-first heading', () => {
  assert.match(form, /useState\(isFirstPortfolio \? "Long-term RUB portfolio" : ""\)/);
  assert.match(form, /t\(isFirstPortfolio \? "First portfolio" : "Portfolios"\)/);
});
