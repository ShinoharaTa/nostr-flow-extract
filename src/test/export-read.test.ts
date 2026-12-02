import { describe, expect, it } from "vitest";
import { ExportError, parseExport } from "../export/read.js";

const hex = (n: number) => n.toString(16).padStart(64, "0");
const header = {
  type: "header",
  format: "nostr-topic-digest/export",
  version: 1,
  exported_at: 1_800_100_000,
  window: { from: 1_800_000_000, until: 1_800_003_600 },
  range: { from: 1_799_913_600, until: 1_800_090_000 },
  bucket_seconds: 1800,
  topic: {
    id: "nostrasia",
    version: 2,
    name: "Nostrasia",
    description: "",
    include: ["nostrasia"],
    exclude: [],
    lanes: [{ id: "venue", name: "会場", description: "", default: true, include: [] }],
  },
};
const post = {
  type: "post",
  id: hex(1),
  pubkey: hex(2),
  created_at: 1_800_000_060,
  content: "nostrasia",
  warning: false,
  reply: [],
  root: [],
  quote: [],
  hashtags: [],
  match: { confidence: 0.9, lane: "venue", reason: "", topic_version: 2 },
  terms: ["nostrasia"],
  lane_term: null,
};
const lines = (...values: unknown[]) => values.map((value) => JSON.stringify(value)).join("\n");

describe("parseExport", () => {
  it("header、取得状況、プロフィール、投稿を読み分ける(空の行は飛ばす)", () => {
    const data = parseExport(
      `${lines(
        header,
        {
          type: "coverage",
          relay: "wss://a.example",
          bucket_start: 1_800_000_000,
          status: "complete",
        },
        { type: "profile", pubkey: hex(2), name: "alice", picture: null, bot: false },
        post,
      )}\n\n`,
    );
    expect(data.header.topic.version).toBe(2);
    expect(data.coverage).toHaveLength(1);
    expect(data.profiles.get(hex(2))?.name).toBe("alice");
    expect(data.posts.map((line) => line.content)).toEqual(["nostrasia"]);
  });

  it("最初の行が header でないもの、知らない版は読まない", () => {
    expect(() => parseExport(lines(post))).toThrow(/header でない/);
    expect(() => parseExport(lines({ ...header, version: 2 }))).toThrow(
      new ExportError("書き出しの版 2 は読めない(読めるのは版 1)"),
    );
    expect(() => parseExport("")).toThrow(/header がない/);
  });

  it("形の違う行は、何行目かを添えて断る", () => {
    expect(() => parseExport(lines(header, { ...post, id: "abc" }))).toThrow(/2 行目.*\/id/);
    expect(() => parseExport(lines(header, { ...post, extra: 1 }))).toThrow(ExportError);
    expect(() => parseExport(`${lines(header)}\n{`)).toThrow(/2 行目を JSON として読めない/);
    expect(() => parseExport(lines(header, header))).toThrow(/2 つ目の header/);
  });
});
