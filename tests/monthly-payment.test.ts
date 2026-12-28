import { expect, it } from "vitest";
import { s, sheet } from "../eval/cases";
import { calculate } from "../src/core/calculate";
import { defaultSettings } from "../src/core/schema";

it("空欄の月額は日別支払額を上書きせず、明示した0円は優先する", () => {
  const input = sheet([s("2026-11-02", "09:00", "10:00", 1500)]);
  input.monthlyPaid = [{ month: "2026-11", amount: null }];
  const daily = calculate(input, defaultSettings);
  expect(daily.paid).toBe(1500);
  expect(daily.gap).toBe(0);

  input.monthlyPaid.push({ month: "2026-11", amount: 0 });
  const monthly = calculate(input, defaultSettings);
  expect(monthly.paid).toBe(0);
  expect(monthly.gap).toBe(1500);

  input.monthlyPaid[0].month = "";
  expect(calculate(input, defaultSettings).paid).toBe(0);
  input.monthlyPaid[1].month = "";
  expect(() => calculate(input, defaultSettings)).toThrow("対象月");
});
