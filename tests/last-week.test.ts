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

it.each([
  "先週（月・火曜）17:00〜21:00勤務。時給1400円。休憩なし。毎日の支払額5600円。",
  "月曜と火曜の記録です。先週、17:00〜21:00勤務。時給1400円。休憩なし。毎日の支払額5600円。",
  "先週の月曜および火曜に17:00〜21:00勤務。時給1400円。休憩なし。毎日の支払額5600円。",
  "先週の月曜 17:00〜21:00勤務、支払額5600円。火曜も同じです。時給1400円。休憩なし。",
  "先週の勤務は17:00〜21:00。月曜は支払額5600円、火曜は支払額5600円。時給1400円。休憩なし。",
  "先週の支払額5600円。月曜は17:00〜21:00、火曜は17:00〜21:00。時給1400円。休憩なし。",
])("先週の共通の勤務と支払額を両方の曜日に転記する（%s）", async (text) => {
  const { sheet } = await extractSheet(
    {
      text,
      images: [],
      prefecture: "東京都",
      payType: "hourly",
      referenceDate: "2026-11-06",
    },
    createProvider({ AI_PROVIDER: "mock" }),
  );
  const result = calculate(sheet, defaultSettings);
  expect(
    result.days.map(({ date, minutes, paid }) => [date, minutes, paid]),
  ).toEqual([
    ["2026-10-26", 240, 5600],
    ["2026-10-27", 240, 5600],
  ]);
  expect(result.gap).toBe(0);
});

it.each([
  "先週は毎日休憩19:00〜19:30。月曜は17:00〜21:00、火曜は17:00〜21:00。時給1400円。毎日の支払額4900円。",
  "先週の月曜17:00〜21:00、火曜17:00〜21:00。毎日休憩19:00〜19:30。時給1400円。毎日の支払額4900円。",
])("先週の各日の勤務から共通の休憩を引く（%s）", async (text) => {
  const { sheet } = await extractSheet(
    {
      text,
      images: [],
      prefecture: "東京都",
      payType: "hourly",
      referenceDate: "2026-11-06",
    },
    createProvider({ AI_PROVIDER: "mock" }),
  );
  const result = calculate(sheet, defaultSettings);
  expect(
    result.days.map(({ minutes, breakMinutes }) => [minutes, breakMinutes]),
  ).toEqual([
    [210, 30],
    [210, 30],
  ]);
  expect(result.gap).toBe(0);
});

it.each(["コマの長さ90分", "1コマ90分"])(
  "曜日の前に書いた共通のコマ数を各日の授業に転記する（%s）",
  async (length) => {
    const { sheet } = await extractSheet(
      {
        text: `先週はどちらも２コマ。月曜は17:00〜20:00、火曜は17:00〜20:00。コマ給2000円、${length}。毎日の支払額3000円。`,
        images: [],
        prefecture: "東京都",
        payType: "class",
        referenceDate: "2026-11-06",
      },
      createProvider({ AI_PROVIDER: "mock" }),
    );
    expect(sheet.shifts.map(({ date, classes }) => [date, classes])).toEqual([
      ["2026-10-26", 2],
      ["2026-10-27", 2],
    ]);
    expect(
      calculate(sheet, defaultSettings).days.map(({ contract }) => contract),
    ).toEqual([4000, 4000]);
  },
);

it("曜日の前に書いた共通の準備時間を各日の勤務に入れる", async () => {
  const { sheet } = await extractSheet(
    {
      text: "先週はどちらも準備15分。月曜17:00〜21:00、火曜17:00〜21:00。時給1400円。毎日の支払額5600円。",
      images: [],
      prefecture: "東京都",
      payType: "hourly",
      referenceDate: "2026-11-06",
    },
    createProvider({ AI_PROVIDER: "mock" }),
  );
  expect(
    calculate(sheet, defaultSettings).days.map(
      ({ outsideMinutes }) => outsideMinutes,
    ),
  ).toEqual([15, 15]);
});

it("『毎日の支払額は』に続く額を各日に転記する", async () => {
  const { sheet } = await extractSheet(
    {
      text: "先週の月曜は17:00〜21:00勤務、火曜は18:00〜20:00勤務。毎日の支払額は5600円。時給1400円。",
      images: [],
      prefecture: "東京都",
      payType: "hourly",
      referenceDate: "2026-11-06",
    },
    createProvider({ AI_PROVIDER: "mock" }),
  );
  expect(sheet.shifts.map(({ paid }) => paid)).toEqual([5600, 5600]);
  expect(calculate(sheet, defaultSettings).paid).toBe(11200);
});
