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

it.each([
  ["対象年外の月", [{ month: "2027-01", amount: null }]],
  [
    "10行",
    Array.from({ length: 10 }, () => ({ month: "2026-11", amount: null })),
  ],
] as const)("金額が空欄なら%sでも検算から外す", (_, monthlyPaid) => {
  const input = sheet([s("2026-11-02", "09:00", "10:00", 1500)]);
  input.monthlyPaid = [...monthlyPaid];
  const { paid, gap } = calculate(input, defaultSettings);
  expect({ paid, gap }).toEqual({ paid: 1500, gap: 0 });
});
