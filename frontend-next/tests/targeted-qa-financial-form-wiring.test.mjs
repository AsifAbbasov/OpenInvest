import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const components = "../src/features/portfolio/components/";
const source = name => readFile(new URL(`${components}${name}.tsx`, import.meta.url), "utf8");
// Guard every business command, including non-appending CSV review.
for (const [component, commands] of [
  ["CreatePortfolioForm", ["createPortfolio"]],
  ["AddTransactionForm", ["appendTransaction"]],
  ["TransactionRepairControls", ["correctTransaction", "reverseTransaction"]],
  ["ManualValuationCell", ["upsertManualValuation", "clearManualValuation"]],
  ["ImportUploadReviewPanel", ["reviewPortfolioImport", "appendReviewedPortfolioImport"]],
]) {
  test(`${component} passes access recovery to every protected command`, async () => {
    const content = await source(component);
    for (const command of commands) {
      const start = content.indexOf(component === "ManualValuationCell" ? `${command}(` : `await ${command}(`);
      assert.notEqual(start, -1, `missing ${command} call`);
      const end = content.indexOf(");", start);
      assert.ok(end > start, `missing ${command} call end`);
      if(component === "ManualValuationCell") {
        assert.match(content.slice(start,end), /context\.auth/, `${command} must receive authenticated context`);
        assert.match(content,/const auth = \{accessToken, captureAccess\}/);
      } else assert.match(content.slice(start, end), /\bcaptureAccess\b/, `${command} must receive access recovery`);
    }
  });
}

// Explicit propagation from the authenticated pages to the form props.
for (const [parent, children] of [
  ["PortfolioListSlice", ["CreatePortfolioForm"]],
  ["PortfolioDetailSlice", ["AddTransactionForm", "ImportUploadReviewPanel", "TransactionRepairControls", "PositionsBlock"]],
  ["PositionsBlock", ["ManualValuationCell"]],
]) {
  test(`${parent} supplies recovery to all financial children`, async () => {
    const content = await source(parent);
    for (const child of children) {
      const instances = [...content.matchAll(new RegExp(`<${child}\\b[\\s\\S]*?/>`, "g"))];
      assert.equal(instances.length, parent === "PositionsBlock" ? 2 : 1, `missing ${child} instance`);
      for (const instance of instances) {
        assert.match(instance[0], /\bcaptureAccess=\{captureAccess\}/, `${child} must receive the recovery owner`);
      }
    }
  });
}
