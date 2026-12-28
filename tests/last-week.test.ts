import { expect, it } from "vitest";
import { extractSheet } from "../server/pipeline";
import { createProvider } from "../server/providers";
import { calculate } from "../src/core/calculate";
import { defaultSettings } from "../src/core/schema";

it("先週の曜日ごとに異なる時刻と支払額をその日の勤務にだけ入れる", async () => {
  const { sheet } = await extractSheet(
    {
      text: "先週の月曜 17:00〜21:00勤務、支払額5600円。\n火曜 18:00〜20:00勤務、支払額2000円。時給1400円。",
      images: [],
      prefecture: "東京都",
      payType: "hourly",
      referenceDate: "2026-11-06",
    },
    createProvider({ AI_PROVIDER: "mock" }),
  );

  expect(sheet.shifts.map(({ date, paid }) => ({ date, paid }))).toEqual([
    { date: "2026-10-26", paid: 5600 },
    { date: "2026-10-27", paid: 2000 },
  ]);
  const result = calculate(sheet, defaultSettings);
  expect(result.days.map(({ minutes }) => minutes)).toEqual([240, 120]);
  expect(result.expected).toBe(8400);
  expect(result.paid).toBe(7600);
  expect(result.gap).toBe(800);
});

it("「先週は」「日曜日に」と書いても曜日を落とさず、各日の支払額を適用する", async () => {
  const { sheet } = await extractSheet(
    {
      text: "先週は月曜夕方17:00〜20:00勤務。続いて日曜日に18:00〜21:00勤務。両日とも休憩なし。各日の支払額4500円。時給1500円。",
      images: [],
      prefecture: "東京都",
      payType: "hourly",
      referenceDate: "2026-11-10",
    },
    createProvider({ AI_PROVIDER: "mock" }),
  );
  expect(sheet.shifts.map(({ date, paid, uncertain }) => ({ date, paid, uncertain }))).toEqual([
    { date: "2026-11-02", paid: 4500, uncertain: [] },
    { date: "2026-11-08", paid: 4500, uncertain: [] },
  ]);
  expect(calculate(sheet, defaultSettings).gap).toBe(0);
});
