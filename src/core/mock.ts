import {
  blankSheet,
  blankShift,
  blockSchema,
  type ExtractionInput,
  type Sheet,
  type Block,
} from "./schema";
import { samples } from "../data/samples";
import { FALLBACK_TEMPLATE } from "./message";
import { dayNumber, dayString } from "./time";
const rangePattern =
  /(\d{1,2}):([0-5]\d)\s*(?:〜|～|~|—|－|-|から)\s*(?:翌(?:日)?)?(\d{1,2}):([0-5]\d)/g;
const paidPattern =
  /(?:支払(?:われた)?(?:額)?|支給(?:額)?|受取(?:額)?)\s*(\d+)\s*円/;
const noBreakPattern = /休憩\s*(?:なし|0分)/;
function clock(h: string, m: string) {
  return `${h.padStart(2, "0")}:${m}`;
}
export function mockExtract(input: ExtractionInput): Sheet {
  if (input.sampleId)
    return structuredClone(samples.find((s) => s.id === input.sampleId)!.sheet);
  const sheet = blankSheet(input.prefecture, input.payType);
  sheet.messageTemplate = FALLBACK_TEMPLATE;
  const text = input.text.normalize("NFKC").replace(/(?<=\d),(?=\d{3})/g, "");
  sheet.rate =
    Number(
      text.match(
        input.payType === "hourly"
          ? /時給\s*(\d+(?:\.\d+)?)\s*円?/
          : /(?:1コマ|コマ単価|コマ給)\s*(\d+)\s*円/,
      )?.[1],
    ) || null;
  sheet.classMinutes =
    Number(
      text.match(
        /(?:1コマ\s*(?:\d+\s*円[・、 ]*)?|コマの長さ\s*)(\d+)\s*分/,
      )?.[1],
    ) || null;
  const dates = [...text.matchAll(/(2026)[/年-](\d{1,2})[/月-](\d{1,2})日?/g)];
  let chunks: { date: string | null; text: string }[] = [];
  let sharedPaid: string | undefined;
  let sharedNoBreak = false;
  if (dates.length) {
    chunks = dates.map((m, i) => ({
      date: `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`,
      text: text.slice(m.index!, dates[i + 1]?.index ?? text.length),
    }));
  } else if (/先週/.test(text)) {
    const now = dayNumber(input.referenceDate),
      dow = new Date(input.referenceDate).getUTCDay(),
      monday = now - ((dow + 6) % 7) - 7;
    const weekText = text
      .slice(text.indexOf("先週") + 2)
      .replace(/^\s*[のは]?\s*/, "");
    const weekdays = "月火水木金土日";
    const labels = [
      ...weekText.matchAll(
        /([月火水木金土日])曜日?|(?<![^\s、,・。とは])([月火水木金土日])(?=[\s、,・。とはのにも\d]|$)/g,
      ),
    ];
    const byDate = new Map<string, string>();
    const group = new Set<string>();
    let splitGroups = false;
    for (const [i, label] of labels.entries()) {
      group.add(dayString(monday + weekdays.indexOf(label[1] ?? label[2])));
      const next = labels[i + 1];
      const facts = weekText.slice(label.index! + label[0].length, next?.index);
      if (next && /^[\s、,・とはのも]*$/.test(facts)) continue;
      if (next) splitGroups = true;
      for (const date of group) {
        const previous = byDate.get(date);
        byDate.set(date, previous ? `${previous}。${facts}` : facts);
      }
      group.clear();
    }
    chunks = Array.from(byDate, ([date, facts]) => ({
      date,
      text: splitGroups ? facts : text,
    }));
    if (splitGroups) {
      sharedPaid = text.match(
        new RegExp(`(?:毎日|各日)(?:の|は)?\\s*${paidPattern.source}`),
      )?.[1];
      const sharedDays = byDate.size === 2 ? "(?:毎日|各日|両日とも)" : "(?:毎日|各日)";
      sharedNoBreak = new RegExp(
        `${sharedDays}(?:の|は)?\\s*${noBreakPattern.source}`,
      ).test(text);
    }
  }
  if (!chunks.length && text.trim()) chunks = [{ date: null, text }];
  for (const chunk of chunks) {
    const s = blankShift(chunk.date);
    s.blocks = [];
    s.evidence = chunk.text.slice(0, 1500);
    s.classes =
      Number(chunk.text.match(/(?:授業\s*)?(\d+)\s*コマ/)?.[1]) || null;
    const paid = chunk.text.match(paidPattern)?.[1] ?? sharedPaid;
    s.paid = paid === undefined ? null : Number(paid);
    for (const m of chunk.text.matchAll(rangePattern)) {
      const before = chunk.text.slice(Math.max(0, m.index! - 10), m.index!);
      const after = chunk.text.slice(
        m.index! + m[0].length,
        m.index! + m[0].length + 4,
      );
      const kind = (before.match(/(準備|報告書|研修|片付け|休憩)\s*$/)?.[1] ??
        after.match(/^\s*(休憩)/)?.[1] ??
        (input.payType === "class" ? "授業" : "勤務")) as Block["kind"];
      s.blocks.push({
        kind,
        start: clock(m[1], m[2]),
        end: clock(m[3], m[4]),
        instructed:
          ["勤務", "授業", "休憩"].includes(kind) || /指示|義務/.test(text)
            ? "yes"
            : "unknown",
      });
    }
    for (const kind of ["準備", "報告書", "研修", "片付け"] as const) {
      if (s.blocks.some((b) => b.kind === kind)) continue;
      const durationFirst = chunk.text.match(
        new RegExp(
          `(?:^|[。、,.\\n]|(?:勤務|授業)(?:の)?)\\s*(前|後)に\\s*(\\d+)\\s*分\\s*${kind}` +
            `(?:した|しました)?(?=\\s*(?:$|[。、,.()\\n]|と(?:前|後)に))`,
        ),
      );
      const explicit = durationFirst && Number(durationFirst[2]) !== 0
        ? durationFirst
        : null;
      const kindFirst = chunk.text.match(new RegExp(`${kind}\\s*(\\d+)\\s*分`));
      const minutes = explicit?.[2] ?? kindFirst?.[1];
      if (minutes) {
        const before = explicit ? explicit[1] === "前" : kind === "準備";
        const relative: NonNullable<Block["relative"]> = {
          edge: before ? "before" : "after",
          minutes: Number(minutes),
        };
        const canNormalize =
          !explicit || blockSchema.shape.relative.safeParse(relative).success;
        if (!canNormalize)
          s.uncertain.push(`${kind}の分数が範囲外です。開始・終了を確認してください。`);
        s.blocks.push({
          kind,
          start: null,
          end: null,
          relative: canNormalize ? relative : undefined,
          instructed: /指示|義務/.test(text) ? "yes" : "unknown",
        });
      }
    }
    if (!s.blocks.length) s.blocks = blankShift().blocks;
    if (
      !sharedNoBreak &&
      !noBreakPattern.test(chunk.text) &&
      !s.blocks.some((b) => b.kind === "休憩")
    )
      s.uncertain.push(
        "休憩の有無・時刻を確認してください。休憩時間だけの記載では時刻を推定しません。",
      );
    if (!s.date)
      s.uncertain.push("年月日が不明です。曜日だけからは日付を決めません。");
    sheet.shifts.push(s);
  }
  const q: string[] = [];
  if (
    !sheet.shifts.length ||
    sheet.shifts.some(
      (s) => !s.date || s.blocks.some((b) => !b.start && !b.relative),
    )
  )
    q.push("勤務した年月日と、開始・終了の時刻を教えてください。");
  if (!sheet.rate) q.push("時給、または1コマの単価と長さはいくらですか。");
  if (sheet.shifts.some((s) => s.paid === null))
    q.push(
      "同じ勤務に対する控除前の支払額はいくらですか。交通費等は除いてください。",
    );
  if (sheet.shifts.some((s) => s.uncertain.length) && q.length < 3)
    q.push("休憩の時刻と、準備・報告書が指示された作業かを確認できますか。");
  if (input.images.length && !input.sampleId)
    q.unshift(
      "mockは写真を読めません。表を手で入力するか、本番AIの接続を使ってください。",
    );
  sheet.questions = q.slice(0, 3);
  return sheet;
}
