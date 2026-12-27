import { formatDecimalForDisplay, formatExactRatioAsPercent, type DisplayLanguage } from "../../common/presentation/format.ts";

// All financial presentation uses the common exact decimal formatter.
export function formatDividendMoney(amount: string, language: DisplayLanguage = "en") {
  return `${formatDecimalForDisplay(amount, language)} ₽`;
}

export function formatGrossYield(ratio: string | null, language: DisplayLanguage = "en") {
  return formatExactRatioAsPercent(ratio, language);
}
