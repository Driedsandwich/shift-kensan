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
  /(?<!(?:月間|月額|月合計)\s*の?\s*)(?<!予定\s*の?\s*)(?:支払(?:われた)?(?:額)?|支給(?:額)?|受取(?:額)?)\s*(?:は\s*)?(\d+)\s*円(?!\s*\(\s*予定(?:のみ)?\s*\))/;
const noBreakPattern = /休憩\s*(?:なし|0分)/;
const weekdayPattern =
  /([月火水木金土日])曜日?|(?<![^\s、,・。とは(])([月火水木金土日])(?=[\s、,・。とはのにも)\d]|$)/g;
// Text right after "準備15分" that says the work did not happen.
const notDone =
  "(?:\\s*\\(\\s*(?:予定のみ|この日はやっていない|誤記)\\s*\\)|" +
  "\\s*(?:は|を|も)?\\s*(?:やって|行って|行なって|して)(?:い)?(?:ない|ません|なかった)|" +
  "\\s*(?:は|を|も)?\\s*(?:やら|行わ|し)(?:なかった|ない|ず)|" +
  "\\s*(?:は|を|も)?\\s*(?:やり|行い|し)ません|" +
  "\\s*(?:は|も)?\\s*(?:なし|無し|なかった|ありません))";
function classCount(text: string) {
  const count = text.match(
    /授業\s*(?:は|を)?\s*(\d+)\s*コマ(?!\s*\d+\s*円)|(?<!\d)(?!1\s*コマ\s*\d+\s*[分円])(\d+)\s*コマ/,
  );
  return count ? Number(count[1] ?? count[2]) : null;
}
function clock(h: string, m: string) {
  return `${h.padStart(2, "0")}:${m}`;
}
function readBlocks(
  text: string,
  payType: Sheet["payType"],
  instructed: boolean,
) {
  const blocks: Block[] = [];
  const uncertain: string[] = [];
  const zeroKinds = new Set<Block["kind"]>();
  for (const m of text.matchAll(rangePattern)) {
    const before = text.slice(Math.max(0, m.index! - 10), m.index!);
    const after = text.slice(
      m.index! + m[0].length,
      m.index! + m[0].length + 4,
    );
    const kind = (before.match(/(準備|報告書|研修|片付け|休憩)\s*$/)?.[1] ??
      after.match(/^\s*(休憩)/)?.[1] ??
      (payType === "class" ? "授業" : "勤務")) as Block["kind"];
    blocks.push({
      kind,
      start: clock(m[1], m[2]),
      end: clock(m[3], m[4]),
      instructed:
        ["勤務", "授業", "休憩"].includes(kind) || instructed
          ? "yes"
          : "unknown",
    });
  }
  for (const kind of ["準備", "報告書", "研修", "片付け"] as const) {
    if (blocks.some((b) => b.kind === kind)) continue;
    const durationFirst = text.match(
      new RegExp(
        `(?:^|[。、,.\\n]|(?:勤務|授業)(?:の)?)\\s*(前|後)に\\s*(\\d+)\\s*分\\s*${kind}` +
          `(?:した|しました)?(?!\\s*\\(\\s*(?:予定のみ|この日はやっていない|誤記)\\s*\\))` +
          `(?=\\s*(?:$|[。、,.()\\n]|と(?:前|後)に))`,
      ),
    );
    const explicit =
      durationFirst && Number(durationFirst[2]) !== 0 ? durationFirst : null;
    const kindFirst = text.match(
      new RegExp(`${kind}\\s*(\\d+)\\s*分(?!${notDone})`),
    );
    const minutes = Number(explicit?.[2] ?? kindFirst?.[1] ?? durationFirst?.[2]);
    if (
      minutes === 0 ||
      (Number.isNaN(minutes) &&
        new RegExp(
          `${kind}(?:\\s*\\d+\\s*分)?(?:した|しました)?${notDone}`,
        ).test(text))
    )
      zeroKinds.add(kind);
    if (minutes) {
      const edge = explicit?.[1] ?? (kindFirst &&
        text.slice(0, kindFirst.index).match(
          /(?:^|[。、,.\n]|(?:勤務|授業)(?:の)?)\s*(前|後)に\s*$/,
        )?.[1]);
      const before = edge ? edge === "前" : kind === "準備";
      const relative: NonNullable<Block["relative"]> = {
        edge: before ? "before" : "after",
        minutes,
      };
      const canNormalize =
        !explicit || blockSchema.shape.relative.safeParse(relative).success;
      if (!canNormalize)
        uncertain.push(`${kind}の分数が範囲外です。開始・終了を確認してください。`);
      blocks.push({
        kind,
        start: null,
        end: null,
        relative: canNormalize ? relative : undefined,
        instructed: instructed ? "yes" : "unknown",
      });
    }
  }
  return { blocks, uncertain, zeroKinds };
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
  let sharedText = "";
  let sharedPaid: string | undefined;
  let sharedNoBreak = false;
  let splitGroups = false;
  if (dates.length) {
    chunks = dates.map((m, i) => ({
      date: `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`,
      text: text.slice(m.index!, dates[i + 1]?.index ?? text.length),
    }));
  } else if (/先週/.test(text)) {
    const now = dayNumber(input.referenceDate),
      dow = new Date(input.referenceDate).getUTCDay(),
      monday = now - ((dow + 6) % 7) - 7;
    let weekText = text
      .slice(text.indexOf("先週") + 2)
      .replace(/^\s*[のは]?\s*/, "");
    let labels = [...weekText.matchAll(weekdayPattern)];
    if (!labels.length) {
      weekText = text;
      labels = [...weekText.matchAll(weekdayPattern)];
    }
    const weekdays = "月火水木金土日";
    const byDate = new Map<string, string>();
    const group = new Set<string>();
    for (const [i, label] of labels.entries()) {
      group.add(dayString(monday + weekdays.indexOf(label[1] ?? label[2])));
      const next = labels[i + 1];
      const facts = weekText.slice(label.index! + label[0].length, next?.index);
      if (next && /^(?:[\s、,・とはのも]|および|及び)*$/.test(facts)) continue;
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
      // 曜日が出る前にまとめて書いた内容は、各日の記載がないときに使う。
      const prefix = weekText.slice(0, labels[0].index);
      const sharedDays = byDate.size === 2 ? "(?:毎日|各日|両日とも)" : "(?:毎日|各日)";
      const daily = `${sharedDays}(?:の|は)?[\\s、,]*`;
      const sharedBreak = text.match(
        new RegExp(`${daily}(休憩\\s*${rangePattern.source})`),
      )?.[1];
      sharedText = sharedBreak ? `${prefix}。${sharedBreak}` : prefix;
      sharedPaid =
        text.match(new RegExp(`${daily}${paidPattern.source}`))?.[1] ??
        prefix.match(paidPattern)?.[1];
      sharedNoBreak =
        noBreakPattern.test(prefix) ||
        new RegExp(`${daily}${noBreakPattern.source}`).test(text);
    }
  }
  if (!chunks.length && text.trim()) chunks = [{ date: null, text }];
  const instructed = /指示|義務/.test(text);
  const shared = readBlocks(sharedText, input.payType, instructed);
  const sharedClasses = classCount(sharedText);
  let previousNoBreak = false;
  for (const chunk of chunks) {
    const s = blankShift(chunk.date);
    const sameAsPrevious =
      splitGroups && /^\s*も同じ(?:です)?(?=\s*(?:[。、,.]|$))/.test(chunk.text);
    const previous = sameAsPrevious ? sheet.shifts.at(-1) : undefined;
    const noBreak: boolean =
      noBreakPattern.test(chunk.text) ||
      sharedNoBreak ||
      (sameAsPrevious && previousNoBreak);
    const local = readBlocks(chunk.text, input.payType, instructed);
    const inherited = previous ?? shared;
    s.blocks = local.blocks;
    s.uncertain = local.uncertain;
    const localKinds = new Set([...local.zeroKinds, ...local.blocks.map((block) => block.kind)]);
    for (const block of inherited.blocks) {
      if (localKinds.has(block.kind) || (noBreak && block.kind === "休憩"))
        continue;
      s.blocks.push({ ...block });
      s.uncertain.push(
        ...inherited.uncertain.filter((note) => note.startsWith(block.kind)),
      );
    }
    s.evidence = chunk.text.slice(0, 1500);
    s.classes = classCount(chunk.text) ?? previous?.classes ?? sharedClasses;
    const paid = chunk.text.match(paidPattern)?.[1];
    const unknownPaid = /(?:支払|支給|受取)額?\s*(?:は\s*)?不明/.test(chunk.text);
    if (paid !== undefined) s.paid = Number(paid);
    else if (!unknownPaid)
      s.paid = previous ? previous.paid : sharedPaid === undefined ? null : Number(sharedPaid);
    if (!s.blocks.length) s.blocks = blankShift().blocks;
    if (!noBreak && !s.blocks.some((b) => b.kind === "休憩"))
      s.uncertain.push(
        "休憩の有無・時刻を確認してください。休憩時間だけの記載では時刻を推定しません。",
      );
    previousNoBreak = noBreak;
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
