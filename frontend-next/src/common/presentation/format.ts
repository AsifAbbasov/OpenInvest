import type { Money } from "@/common/api/openinvest";

export type DisplayLanguage = "en" | "ru";

export function formatMoney(value: Money, language: DisplayLanguage = "en") {
  return `${formatDecimalForDisplay(value.amount, language)} ₽`;
}

export function formatNullableDecimal(value: string | null, language: DisplayLanguage = "en") {
  return value === null ? (language === "ru" ? "Пока недоступно" : "Not available yet") : formatQuantityForDisplay(value, language);
}

function decimalSeparator(language: DisplayLanguage) {
  return language === "ru" ? "," : ".";
}

// Calendar values are not instants: never parse these through a local timezone.
export function formatDateForDisplay(value: string, language: DisplayLanguage = "en") {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return language === "ru" && match ? `${match[3]}.${match[2]}.${match[1]}` : value;
}

// SystemTimestamp is UTC, unlike a business date. Keep the full timestamp,
// including fractional seconds, rather than converting to browser local time.
export function formatSystemTimestampForDisplay(value: string, language: DisplayLanguage = "en") {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})(\.\d+)?Z$/.exec(value);
  if (!match || language === "en") return value;
  return `${formatDateForDisplay(match[1], language)} ${match[2]}${(match[3] ?? "").replace(".", ",")} UTC`;
}

export function formatMonthForDisplay(value: string, language: DisplayLanguage = "en") {
  const match = /^(\d{4})-(\d{2})$/.exec(value);
  if (!match) return value;
  const month = Number(match[2]);
  if (month < 1 || month > 12) return value;
  const months = language === "ru"
    ? ["январь", "февраль", "март", "апрель", "май", "июнь", "июль", "август", "сентябрь", "октябрь", "ноябрь", "декабрь"]
    : ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  return `${months[month - 1]} ${match[1]}`;
}

// Exact ratio presentation with no rounding; preserves all supplied significant digits.
export function formatExactRatioAsPercent(value: string | null, language: DisplayLanguage = "en") {
  if (value === null) return "—";
  const shifted = shiftDecimalRight(value, 2);
  const [integer, fraction = ""] = shifted.split(".");
  const significant = fraction.replace(/0+$/, "");
  return `${integer}${significant ? decimalSeparator(language) + significant : ""}${language === "ru" ? "\u00a0" : ""}%`;
}

export function formatDecimalForDisplay(value: string, language: DisplayLanguage = "en") {
  const rounded = roundHalfEven(value, 2);
  const [integerPart, visibleFraction = ""] = rounded.split(".");
  const groupedInteger = integerPart.replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return `${groupedInteger}${decimalSeparator(language)}${visibleFraction}`;
}

export function formatQuantityForDisplay(value: string, language: DisplayLanguage = "en") {
  const sign = value.startsWith("-") ? "-" : "";
  const unsigned = sign ? value.slice(1) : value;
  const [integerPart = "0", fractionalPart = ""] = unsigned.split(".");
  const groupedInteger = integerPart.replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  const significantFraction = fractionalPart.replace(/0+$/, "");
  return significantFraction === "" ? `${sign}${groupedInteger}` : `${sign}${groupedInteger}${decimalSeparator(language)}${significantFraction}`;
}

// acquisitionBasisWeight is already calculated by the Go backend. This only changes
// the representation from a canonical ratio string (0.34210000) to a UI percent (34.2%).
export function formatRatioAsPercent(value: string | null, language: DisplayLanguage = "en") {
  if (value === null) {
    return language === "ru" ? "Не определено" : "Undefined";
  }
  return `${roundHalfEven(shiftDecimalRight(value, 2), 1).replace(".", decimalSeparator(language))}${language === "ru" ? "\u00a0" : ""}%`;
}

function shiftDecimalRight(value: string, places: number) {
  const sign = value.startsWith("-") ? "-" : "";
  const unsigned = sign ? value.slice(1) : value;
  const [integerPart = "0", fractionalPart = ""] = unsigned.split(".");
  const digits = `${integerPart}${fractionalPart}`;
  const pointIndex = integerPart.length + places;
  const padded = pointIndex >= digits.length ? digits.padEnd(pointIndex + 1, "0") : digits;
  const shiftedIntegerRaw = padded.slice(0, pointIndex) || "0";
  const shiftedInteger = shiftedIntegerRaw.replace(/^0+(?=\d)/, "") || "0";
  const shiftedFraction = padded.slice(pointIndex) || "0";
  return `${sign}${shiftedInteger}.${shiftedFraction}`;
}

function roundHalfEven(value: string, scale: number) {
  const sign = value.startsWith("-") ? "-" : "";
  const unsigned = sign ? value.slice(1) : value;
  const [integerPart = "0", fractionalPart = ""] = unsigned.split(".");
  const paddedFraction = fractionalPart.padEnd(scale + 1, "0");
  const keptDigits = paddedFraction.slice(0, scale).split("");
  const nextDigit = Number(paddedFraction[scale] ?? "0");
  const remainingDigits = paddedFraction.slice(scale + 1);
  const lastKeptDigit = Number(keptDigits[keptDigits.length - 1] ?? "0");
  const hasRemainingNonZero = /[1-9]/.test(remainingDigits);
  const shouldRoundUp = nextDigit > 5 || (nextDigit === 5 && (hasRemainingNonZero || lastKeptDigit % 2 === 1));

  let roundedInteger = integerPart === "" ? "0" : integerPart;
  let roundedFraction = keptDigits;

  if (shouldRoundUp) {
    const incremented = incrementDecimalDigits(roundedInteger, roundedFraction);
    roundedInteger = incremented.integerPart;
    roundedFraction = incremented.fractionalDigits;
  }

  return `${sign}${roundedInteger}.${roundedFraction.join("").padEnd(scale, "0")}`;
}

function incrementDecimalDigits(integerPart: string, fractionalDigits: string[]) {
  const digits = [...integerPart, ...fractionalDigits];
  for (let index = digits.length - 1; index >= 0; index -= 1) {
    if (digits[index] !== "9") {
      digits[index] = String(Number(digits[index]) + 1);
      return {
        integerPart: digits.slice(0, integerPart.length).join(""),
        fractionalDigits: digits.slice(integerPart.length),
      };
    }
    digits[index] = "0";
  }
  digits.unshift("1");
  return {
    integerPart: digits.slice(0, integerPart.length + 1).join(""),
    fractionalDigits: digits.slice(integerPart.length + 1),
  };
}
