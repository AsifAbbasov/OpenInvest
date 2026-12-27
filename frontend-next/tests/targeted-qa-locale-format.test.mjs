import assert from "node:assert/strict";
import test from "node:test";
import { formatMoney, formatQuantityForDisplay, formatRatioAsPercent, formatExactRatioAsPercent, formatDateForDisplay, formatMonthForDisplay } from "../src/common/presentation/format.ts";
import { assetSearchStatusMessage, assetDetailStatusMessage } from "../src/features/assets/assetAccessibility.ts";

const rub = amount => ({amount, currency: "RUB"});

test("QA-E locale money formatting preserves exact large decimal values and half-even rounding", () => {
  assert.equal(formatMoney(rub("99999999999999999999.99500000"), "ru"), "100 000 000 000 000 000 000,00 ₽");
  assert.equal(formatMoney(rub("122500.00000000"), "ru"), "122 500,00 ₽");
  assert.equal(formatMoney(rub("122500.00000000"), "en"), "122 500.00 ₽");
  assert.equal(formatMoney(rub("-12.34500000"), "ru"), "-12,34 ₽");
});

test("QA-E locale quantity and exact return preserve all significant decimal digits", () => {
  assert.equal(formatQuantityForDisplay("0.00000001", "ru"), "0,00000001");
  assert.equal(formatQuantityForDisplay("150.00000000", "ru"), "150");
  assert.equal(formatExactRatioAsPercent("0.63321811", "ru"), "63,321811\u00a0%");
  assert.equal(formatExactRatioAsPercent("0.63321811", "en"), "63.321811%");
  assert.equal(formatExactRatioAsPercent(null, "ru"), "—");
});

test("QA-E localized allocation text is distinct from canonical CSS width", () => {
  assert.equal(formatRatioAsPercent("0.75000000", "ru"), "75,0\u00a0%");
  assert.equal(formatRatioAsPercent("0.75000000"), "75.0%");
  assert.equal(formatRatioAsPercent(null, "ru"), "Не определено");
});

test("QA-E calendar formatting does not reinterpret dates in a timezone", () => {
  assert.equal(formatDateForDisplay("2026-06-01", "ru"), "01.06.2026");
  assert.equal(formatDateForDisplay("2026-06-01", "en"), "2026-06-01");
  assert.equal(formatMonthForDisplay("2026-06", "ru"), "июнь 2026");
  assert.equal(formatDateForDisplay("2026-06-01T00:00:00Z", "ru"), "2026-06-01T00:00:00Z");
});

test("QA-E asset accessibility announcements use the selected language", () => {
  assert.equal(assetSearchStatusMessage("ready", 2, "ru"), "Найдено активов: 2.");
  assert.equal(assetDetailStatusMessage("available", "SBER", "ru"), "Сведения об активе SBER доступны.");
});

test("GK-007 localized month labels are calendar-only and cover all months", () => {
  const ru = ["январь", "февраль", "март", "апрель", "май", "июнь", "июль", "август", "сентябрь", "октябрь", "ноябрь", "декабрь"];
  const en = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  for (let i=0; i<12; i++) {
    const month = `2026-${String(i+1).padStart(2,"0")}`;
    assert.equal(formatMonthForDisplay(month,"ru"), `${ru[i]} 2026`);
    assert.equal(formatMonthForDisplay(month,"en"), `${en[i]} 2026`);
  }
  assert.equal(formatMonthForDisplay("2026-13","ru"),"2026-13");
});
test("GK-007 Russian percentages separate the unit but CSS widths remain canonical", () => {
  assert.equal(formatRatioAsPercent("1.00000000","ru"),"100,0\u00a0%");
  assert.equal(formatExactRatioAsPercent("-0.00000001","ru"),"-0,000001\u00a0%");
  assert.equal(formatRatioAsPercent("1.00000000"),"100.0%");
  assert.equal(formatExactRatioAsPercent("-0.00000001","en"),"-0.000001%");
});
