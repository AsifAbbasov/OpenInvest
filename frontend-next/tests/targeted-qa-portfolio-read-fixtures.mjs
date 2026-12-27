import React from "react";
export default function Link({ href, children, ...props }) {
  return React.createElement("a", { href, ...props }, children);
}
const translate = value => value;
export function importReasonLabel(value) { return value.toLowerCase().replaceAll("_", " "); }
export function useLocale() { return { t: translate, m: translate, label: translate, language: "en" }; }
export function CreatePortfolioForm() { return null; }
export function AddTransactionForm() { return null; }
export function CashFlowIncomeBlock() { return null; }
export function ImportUploadReviewPanel() { return null; }
export function PositionsBlock() { return null; }
export function TransactionRepairControls() { return null; }
