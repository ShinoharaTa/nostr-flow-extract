/**
 * イベントの定義(events/<名前>.yaml)を読む。流れのページ 1 枚ごとに、題、話題、期間、確からしさの下限、
 * タイムテーブルを書く。話題とレーンの定義はコア(nostr-topic-digest)が持ち、書き出しに入っている。
 */
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { parseLocalTime } from "./time.js";

export interface ScheduleConfig {
  readonly from: number;
  readonly until: number;
  readonly title: string;
  /** 全員が同じ場にいる予定の印。 */
  readonly together: boolean;
}

/** 流れのページ 1 枚の定義。時刻は unix 秒。 */
export interface FlowDefinition {
  readonly slug: string;
  readonly title: string;
  /** 話題の ID(コアの topics の id)。 */
  readonly topic: string;
  readonly window: { readonly from: number; readonly until: number };
  /** 判定を使う確からしさの下限。 */
  readonly minConfidence: number;
  /** タイムテーブル。参考にだけ使う(1 本に交わる時間は投稿の増え方から決める)。 */
  readonly timetable: readonly ScheduleConfig[];
}

export class EventError extends Error {}

const DEFAULT_MIN_CONFIDENCE = 0.5;
const ID_PATTERN = /^[a-z0-9][a-z0-9_-]*$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * "2026-11-29 15:00" か "15:00" を読む。時刻だけのときは、base 以降で最初に来るその時刻にする
 * (期間が何日にもわたるときは、日付も書く)。
 */
function parseTimeIn(where: string, value: unknown, base: number): number {
  if (typeof value === "string") {
    const full = parseLocalTime(value);
    if (full !== null) return full;
    const match = /^(\d{2}):(\d{2})$/.exec(value.trim());
    if (match !== null && Number(match[1]) < 24 && Number(match[2]) < 60) {
      const day = new Date(base * 1000);
      day.setHours(Number(match[1]), Number(match[2]), 0, 0);
      const ts = Math.floor(day.getTime() / 1000);
      return ts >= base ? ts : ts + 86_400;
    }
  }
  throw new EventError(
    `${where} は "2026-11-29 15:00" か "15:00" の形で書く(${JSON.stringify(value)} は読めない)`,
  );
}

function parseFlow(index: number, raw: unknown, seen: Set<string>): FlowDefinition {
  if (!isRecord(raw)) throw new EventError(`flows の ${index + 1} 個目は項目の集まりで書く`);
  const { slug, title, topic } = raw;
  if (typeof slug !== "string" || !ID_PATTERN.test(slug)) {
    throw new EventError(
      `flows の ${index + 1} 個目の slug は英小文字・数字・ハイフン・下線で書く`,
    );
  }
  const where = `flows.${slug}`;
  if (seen.has(slug)) throw new EventError(`flows に slug ${slug} が重複している`);
  seen.add(slug);
  if (typeof title !== "string" || title.trim() === "") {
    throw new EventError(`${where}.title にページの題を書く`);
  }
  if (typeof topic !== "string" || !ID_PATTERN.test(topic)) {
    throw new EventError(`${where}.topic に話題の id を 1 つ書く(コアの topics の id)`);
  }

  if (!isRecord(raw.window)) {
    throw new EventError(`${where}.window に { from, until } で始まりと終わりを書く`);
  }
  const from = parseTimeIn(`${where}.window.from`, raw.window.from, 0);
  const until = parseTimeIn(`${where}.window.until`, raw.window.until, from);
  if (until <= from) throw new EventError(`${where}.window の until は from より後にする`);

  const minConfidence = raw.min_confidence ?? DEFAULT_MIN_CONFIDENCE;
  if (typeof minConfidence !== "number" || minConfidence < 0 || minConfidence > 1) {
    throw new EventError(`${where}.min_confidence は 0 以上 1 以下の数にする`);
  }

  const timetable: ScheduleConfig[] = [];
  if (raw.timetable !== undefined && raw.timetable !== null) {
    if (!Array.isArray(raw.timetable))
      throw new EventError(`${where}.timetable は企画の並びで書く`);
    for (const [n, entry] of raw.timetable.entries()) {
      const at = `${where}.timetable の ${n + 1} 個目`;
      if (!isRecord(entry)) throw new EventError(`${at} は項目の集まりで書く`);
      if (typeof entry.title !== "string" || entry.title.trim() === "") {
        throw new EventError(`${at} の title に企画の題を書く`);
      }
      const entryFrom = parseTimeIn(`${at} の at`, entry.at, from);
      const entryUntil = parseTimeIn(`${at} の until`, entry.until, entryFrom);
      if (entryUntil <= entryFrom) throw new EventError(`${at} の until は at より後にする`);
      if (entry.together !== undefined && typeof entry.together !== "boolean") {
        throw new EventError(`${at} の together は true か false で書く`);
      }
      timetable.push({
        from: entryFrom,
        until: entryUntil,
        title: entry.title.trim(),
        together: entry.together === true,
      });
    }
  }

  return {
    slug,
    title: title.trim(),
    topic,
    window: { from, until },
    minConfidence,
    timetable,
  };
}

/** イベントの定義の中身(YAML)を読み、流れのページの定義を返す。 */
export function parseEvent(text: string): FlowDefinition[] {
  let raw: unknown;
  try {
    raw = parse(text);
  } catch (error) {
    throw new EventError(`イベントの定義を YAML として読めない: ${(error as Error).message}`);
  }
  if (!isRecord(raw)) throw new EventError("イベントの定義の一番上は項目の集まりで書く");
  if (!Array.isArray(raw.flows) || raw.flows.length === 0) {
    throw new EventError("flows に流れのページを 1 つ以上書く");
  }
  const seen = new Set<string>();
  return raw.flows.map((flow, index) => parseFlow(index, flow, seen));
}

export function loadEvent(path: string): FlowDefinition[] {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    throw new EventError(`イベントの定義 ${path} を読めない`);
  }
  return parseEvent(text);
}
