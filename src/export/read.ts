/**
 * nostr-topic-digest の書き出し(`npm run export`、JSON Lines)を読む。
 *
 * 1 行ずつ schemas/export-v1.json で確かめる(このファイルはコアの schemas/export-v1.json の写し。
 * 形を変えるときはコアで版を上げ、写しも直す)。型はコアの src/export/export.ts と同じ形。
 */
import { readFileSync } from "node:fs";
import { Ajv, type ValidateFunction } from "ajv";

export const EXPORT_FORMAT = "nostr-topic-digest/export";
export const EXPORT_VERSION = 1;

export class ExportError extends Error {}

export interface Range {
  /** from 以上 until 未満(unix 秒)。 */
  readonly from: number;
  readonly until: number;
}

export interface ExportLane {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly default: boolean;
  readonly include: readonly string[];
}

export interface ExportTopic {
  readonly id: string;
  readonly version: number;
  readonly name: string;
  readonly description: string;
  readonly include: readonly string[];
  readonly exclude: readonly string[];
  readonly lanes: readonly ExportLane[];
}

export interface ExportHeader {
  readonly type: "header";
  readonly format: typeof EXPORT_FORMAT;
  readonly version: typeof EXPORT_VERSION;
  readonly exported_at: number;
  /** 頼まれた期間。 */
  readonly window: Range;
  /** 実際に書き出した範囲(期間の前後に広げたもの)。 */
  readonly range: Range;
  readonly bucket_seconds: number;
  readonly topic: ExportTopic;
}

export interface ExportCoverage {
  readonly type: "coverage";
  readonly relay: string;
  readonly bucket_start: number;
  readonly status: "complete" | "partial" | "missing";
}

export interface ExportProfile {
  readonly type: "profile";
  readonly pubkey: string;
  readonly name: string | null;
  readonly picture: string | null;
  readonly bot: boolean;
}

export interface ExportPost {
  readonly type: "post";
  readonly id: string;
  readonly pubkey: string;
  readonly created_at: number;
  readonly content: string;
  readonly warning: boolean;
  readonly reply: readonly string[];
  readonly root: readonly string[];
  readonly quote: readonly string[];
  readonly hashtags: readonly string[];
  readonly match: {
    readonly confidence: number;
    readonly lane: string | null;
    readonly reason: string;
    readonly topic_version: number;
  } | null;
  /** 本文かハッシュタグに含まれる、話題の手がかりの語。 */
  readonly terms: readonly string[];
  /** レーンの手がかりの語に当たった最初のレーンと、その語。 */
  readonly lane_term: { readonly lane: string; readonly term: string } | null;
}

export type ExportLine = ExportHeader | ExportCoverage | ExportProfile | ExportPost;

/** 読んだ書き出し。投稿は書き出しの順(時刻順、同じ時刻は ID 順)。 */
export interface ExportData {
  readonly header: ExportHeader;
  readonly coverage: readonly ExportCoverage[];
  readonly profiles: ReadonlyMap<string, ExportProfile>;
  readonly posts: readonly ExportPost[];
}

const schema = JSON.parse(
  readFileSync(new URL("../../schemas/export-v1.json", import.meta.url), "utf8"),
);
const ajv = new Ajv({ allErrors: true });
ajv.addSchema(schema, "export");
const validateAny = ajv.getSchema("export") as ValidateFunction;
/** 行の種類ごとの確かめ(どこが違うかを、その種類の形に沿って出すため)。 */
const validators = new Map(
  (["header", "coverage", "profile", "post"] as const).map((type) => [
    type as string,
    ajv.getSchema(`export#/$defs/${type}`) as ValidateFunction,
  ]),
);

/** 書き出しの中身(JSON Lines の文字列)を読む。形が違えば、何行目かを添えて ExportError を投げる。 */
export function parseExport(text: string): ExportData {
  let header: ExportHeader | undefined;
  const coverage: ExportCoverage[] = [];
  const profiles = new Map<string, ExportProfile>();
  const posts: ExportPost[] = [];

  const lines = text.split("\n");
  for (const [index, raw] of lines.entries()) {
    if (raw.trim() === "") continue;
    const at = `${index + 1} 行目`;
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch (error) {
      throw new ExportError(`${at}を JSON として読めない: ${(error as Error).message}`);
    }
    if (header === undefined) {
      // 版の違う書き出しは、形を確かめる前に断る(どの版なら読めるかを出すため)。
      const record = value as Record<string, unknown> | null;
      if (record?.type !== "header" || record.format !== EXPORT_FORMAT) {
        throw new ExportError(
          `${at}が書き出しの header でない(nostr-topic-digest の npm run export で書き出したものを渡す)`,
        );
      }
      if (record.version !== EXPORT_VERSION) {
        throw new ExportError(
          `書き出しの版 ${String(record.version)} は読めない(読めるのは版 ${EXPORT_VERSION})`,
        );
      }
    }
    const type = (value as Record<string, unknown> | null)?.type;
    const validate = (typeof type === "string" ? validators.get(type) : undefined) ?? validateAny;
    if (!validate(value)) {
      const problems = (validate.errors ?? [])
        .slice(0, 3)
        .map((error) => `${error.instancePath || "(全体)"} ${error.message ?? ""}`)
        .join("、");
      throw new ExportError(`${at}の形が schemas/export-v1.json と合わない: ${problems}`);
    }
    const line = value as ExportLine;
    switch (line.type) {
      case "header":
        if (header !== undefined) throw new ExportError(`${at}に 2 つ目の header がある`);
        header = line;
        break;
      case "coverage":
        coverage.push(line);
        break;
      case "profile":
        profiles.set(line.pubkey, line);
        break;
      case "post":
        posts.push(line);
        break;
    }
  }
  if (header === undefined) throw new ExportError("書き出しが空(header がない)");
  return { header, coverage, profiles, posts };
}

export function loadExport(path: string): ExportData {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    throw new ExportError(`${path} を読めない`);
  }
  return parseExport(text);
}
