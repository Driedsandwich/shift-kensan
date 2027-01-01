import { expect, it } from "vitest";
import { extractSheet } from "../server/pipeline";
import { createProvider } from "../server/providers";
import { calculate } from "../src/core/calculate";
import { defaultSettings, type Sheet } from "../src/core/schema";

async function read(text: string, payType: Sheet["payType"] = "hourly") {
  const { sheet } = await extractSheet(
    {
      text,
      payType,
      images: [],
      prefecture: "東京都",
      referenceDate: "2026-11-19",
    },
    createProvider({ AI_PROVIDER: "mock" }),
  );
  return sheet;
}

it.each(["予定の支給額3200円", "支給額3200円（予定）"])(
  "予定額を実際の支払額にしない（%s）",
  async (plan) => {
    const sheet = await read(
      `2026/11/13 14:20〜16:20勤務。休憩なし。${plan}。受取額2800円。時給1600円。`,
    );
    expect(calculate(sheet, defaultSettings)).toMatchObject({ paid: 2800, gap: 400 });
  },
);

it("支払額が不明な日と「も同じ」を共通額で埋めない", async () => {
  const sheet = await read(
    "先週は受取額3200円。水曜16:00〜18:00。木曜17:40〜20:00、支給額は不明。金曜も同じ。各日休憩なし。時給1600円。",
  );
  expect(sheet.shifts.map((shift) => shift.paid)).toEqual([3200, null, null]);
  expect(calculate(sheet, defaultSettings).gap).toBeNull();
});

it("片付けが0分でも勤務と他の作業を読める", async () => {
  const sheet = await read(
    "2026年11月14日 18:10〜19:50勤務。片付け０分、報告書7分。休憩なし。時給1500円。支給額2500円。",
  );
  expect(calculate(sheet, defaultSettings)).toMatchObject({ minutes: 107, gap: 175 });
});

it("作業が0分の日に共通の分数を足さない", async () => {
  const sheet = await read(
    "先週は準備12分。水曜16:00〜18:00。木曜17:40〜20:00。準備0分。各日休憩なし。時給1600円。",
  );
  expect(calculate(sheet, defaultSettings).days.map((day) => day.minutes)).toEqual([132, 140]);
});

it("「勤務の後に準備」の時刻を勤務後に置く", async () => {
  const sheet = await read(
    "2026/11/16 04:59〜05:03勤務。勤務の後に準備4分。時給1600円。休憩なし。",
  );
  expect(sheet.shifts[0].blocks[1]).toMatchObject({ start: "05:03", end: "05:07" });
  expect(calculate(sheet, defaultSettings).days[0].nightMinutes).toBe(1);
});

it.each([["授業2コマ。", 2], ["", null], ["研修のみ、0コマ。", 0]] as const)(
  "コマの長さと実際の授業回数を区別する（%s）",
  async (count, classes) => {
    const sheet = await read(
      `先週の木曜17:00〜18:30勤務。1コマ45分、コマ給1900円。${count}休憩なし。`,
      "class",
    );
    expect(sheet.shifts[0].classes).toBe(classes);
    expect(calculate(sheet, defaultSettings).days[0].contract).toBe(
      classes === null ? null : classes * 1900,
    );
  },
);

it("明記した月額を日別の支払額にしない", async () => {
  const sheet = await read(
    "2026/11/12 18:00〜19:00勤務。月間の受取額12000円。実際の支払額1400円。時給1600円。休憩なし。",
  );
  expect(calculate(sheet, defaultSettings)).toMatchObject({ paid: 1400, gap: 200 });
});

it.each([
  "準備15分はしていません",
  "準備15分していない",
  "準備15分しませんでした",
  "準備15分（予定のみ）",
  "準備15分なし",
])("やっていないと書いた作業を足さない（%s）", async (words) => {
  const sheet = await read(
    `2026/11/12 18:00〜19:00勤務。${words}。時給1600円。休憩なし。`,
  );
  expect(sheet.shifts[0].blocks.map((block) => block.kind)).toEqual(["勤務"]);
});

it.each(["準備15分", "準備15分しました", "準備15分しかしていません", "準備15分は給料に入っていません", "準備15分はしていません。実際は準備10分"])(
  "やった作業は読み落とさない（%s）",
  async (words) => {
    const sheet = await read(
      `2026/11/12 18:00〜19:00勤務。${words}。時給1600円。休憩なし。`,
    );
    expect(sheet.shifts[0].blocks[1]).toMatchObject({
      kind: "準備",
      start: words.includes("10分") ? "17:50" : "17:45",
      end: "18:00",
    });
  },
);

it.each(["前に15分準備（この日はやっていない）", "準備15分はしていません", "準備なし"])(
  "まとめて書いた準備を、やっていない日に足さない（%s）",
  async (words) => {
    const sheet = await read(
      `先週は準備15分。月曜17:00〜21:00、火曜17:00〜21:00。${words}。時給1400円。毎日の支払額5600円。`,
    );
    expect(sheet.shifts.map((shift) => shift.blocks.map((block) => block.kind))).toEqual([
      ["勤務", "準備"],
      ["勤務"],
    ]);
  },
);
