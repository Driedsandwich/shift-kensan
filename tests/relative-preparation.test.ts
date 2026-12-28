import { expect, it } from "vitest";
import { extractSheet } from "../server/pipeline";
import { createProvider } from "../server/providers";
import { calculate } from "../src/core/calculate";
import { defaultSettings } from "../src/core/schema";

it("入力例の『前に15分準備』を勤務前の作業として検算する", async () => {
  const { sheet } = await extractSheet(
    {
      text: "2026-11-02、17:00〜22:30勤務。時給1400円。前に15分準備、後に報告書10分。休憩なし。支払額7700円。準備と報告書は指示されています。",
      images: [],
      prefecture: "東京都",
      payType: "hourly",
      referenceDate: "2026-11-06",
    },
    createProvider({ AI_PROVIDER: "mock" }),
  );

  const result = calculate(sheet, defaultSettings);
  expect({
    minutes: result.minutes,
    night: result.days[0].nightMinutes,
    expected: result.expected,
    gap: result.gap,
  }).toEqual({ minutes: 355, night: 40, expected: 8517, gap: 817 });
});

it("休憩の前や、しなかった作業を勤務前の作業として数えない", async () => {
  const { sheet } = await extractSheet(
    {
      text: "2026-11-10、17:00〜21:00勤務。休憩19:00〜19:30。休憩に入る前に10分片付け。前に15分準備しなかった。時給1400円。",
      images: [],
      prefecture: "東京都",
      payType: "hourly",
      referenceDate: "2026-11-10",
    },
    createProvider({ AI_PROVIDER: "mock" }),
  );
  expect(sheet.shifts[0].blocks.map((block) => block.kind)).toEqual(["勤務", "休憩"]);
  expect(calculate(sheet, defaultSettings).minutes).toBe(210);
});

it("前後の作業が0分なら足さず、範囲外なら時刻の入力を求める", async () => {
  const { sheet } = await extractSheet(
    {
      text: "2026-11-10、17:00〜21:00勤務。前に0分準備。後に481分研修。時給1400円。",
      images: [],
      prefecture: "東京都",
      payType: "hourly",
      referenceDate: "2026-11-10",
    },
    createProvider({ AI_PROVIDER: "mock" }),
  );
  expect(sheet.shifts[0].blocks.map((block) => block.kind)).toEqual(["勤務", "研修"]);
  expect(sheet.shifts[0].uncertain).toContain("研修の分数が範囲外です。開始・終了を確認してください。");
  expect(() => calculate(sheet, defaultSettings)).toThrow("研修の開始・終了");
});

it.each(["予定のみ", "この日はやっていない"])(
  "前に15分準備（%s）を実働に足さない",
  async (note) => {
    const { sheet } = await extractSheet(
      {
        text: `2026-11-02、17:00〜21:00勤務。前に15分準備（${note}）。休憩なし。時給1400円。支払額5600円。`,
        images: [],
        prefecture: "東京都",
        payType: "hourly",
        referenceDate: "2026-11-06",
      },
      createProvider({ AI_PROVIDER: "mock" }),
    );
    const { minutes, gap } = calculate(sheet, defaultSettings);
    expect({ minutes, gap }).toEqual({ minutes: 240, gap: 0 });
  },
);

it("誤記と明記された分数ではなく、その後に書いた実際の準備を使う", async () => {
  const { sheet } = await extractSheet(
    {
      text: "2026-11-02、17:00〜21:00勤務。前に481分準備（誤記）。実際は準備15分。休憩なし。時給1400円。支払額5600円。",
      images: [],
      prefecture: "東京都",
      payType: "hourly",
      referenceDate: "2026-11-06",
    },
    createProvider({ AI_PROVIDER: "mock" }),
  );
  const { minutes, gap } = calculate(sheet, defaultSettings);
  expect({ minutes, gap }).toEqual({ minutes: 255, gap: 350 });
});
