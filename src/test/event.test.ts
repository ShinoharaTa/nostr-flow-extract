import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EventError, loadEvent, parseEvent } from "../event.js";
import { parseLocalTime } from "../time.js";

const at = (text: string) => parseLocalTime(text) as number;

describe("parseEvent", () => {
  it("リポジトリの events/nostrasia-2026.yaml を読める", () => {
    const text = readFileSync(new URL("../../events/nostrasia-2026.yaml", import.meta.url), "utf8");
    const [flow] = parseEvent(text);
    expect(flow?.slug).toBe("nostrasia-2026");
    expect(flow?.topic).toBe("nostrasia");
    expect(flow?.window).toEqual({ from: at("2026-11-28 12:00"), until: at("2026-11-30 12:00") });
    expect(flow?.timetable.filter((entry) => entry.together).length).toBe(6);
    expect(flow?.timetable).toHaveLength(11);
  });

  it("流れのページの題、話題、期間、確からしさの下限、タイムテーブルを読む", () => {
    const flows = parseEvent(`
flows:
  - slug: nostrasia-2026
    title: Nostrasia 2026 当日の流れ
    topic: nostrasia
    window: { from: "2026-11-29 12:00", until: "2026-11-30 00:00" }
    min_confidence: 0.6
    timetable:
      - { at: "15:00", until: "15:20", title: じゃんけん zap タイム 1, together: true }
      - { at: "2026-11-29 13:30", until: "13:45", title: メインセッション 3 }
`);
    expect(flows).toEqual([
      {
        slug: "nostrasia-2026",
        title: "Nostrasia 2026 当日の流れ",
        topic: "nostrasia",
        window: { from: at("2026-11-29 12:00"), until: at("2026-11-30 00:00") },
        minConfidence: 0.6,
        timetable: [
          {
            from: at("2026-11-29 15:00"),
            until: at("2026-11-29 15:20"),
            title: "じゃんけん zap タイム 1",
            together: true,
          },
          {
            from: at("2026-11-29 13:30"),
            until: at("2026-11-29 13:45"),
            title: "メインセッション 3",
            together: false,
          },
        ],
      },
    ]);
  });

  it("確からしさの下限を省くと 0.5、タイムテーブルを省くと空", () => {
    const [flow] = parseEvent(
      "flows:\n  - {slug: d, title: t, topic: x, window: {from: '2026-11-29 12:00', until: '2026-11-29 18:00'}}\n",
    );
    expect(flow?.minConfidence).toBe(0.5);
    expect(flow?.timetable).toEqual([]);
  });

  it("時刻だけのタイムテーブルは、期間の始まり以降で最初に来るその時刻になる(日をまたぐ)", () => {
    const [flow] = parseEvent(`
flows:
  - slug: night
    title: 夜
    topic: x
    window: { from: "2026-11-29 20:00", until: "2026-11-30 04:00" }
    timetable:
      - { at: "01:00", until: "01:30", title: 深夜の部 }
`);
    expect(flow?.timetable).toEqual([
      {
        from: at("2026-11-30 01:00"),
        until: at("2026-11-30 01:30"),
        title: "深夜の部",
        together: false,
      },
    ]);
  });

  const window = "window: {from: '2026-11-29 12:00', until: '2026-11-29 18:00'}";
  it.each([
    ["YAML として壊れている", "flows: [", /YAML/],
    ["flows がない", "title: x", /flows/],
    ["slug の形が違う", `flows:\n  - {slug: A B, title: t, topic: x, ${window}}\n`, /slug/],
    [
      "slug の重複",
      `flows:\n  - {slug: d, title: t, topic: x, ${window}}\n  - {slug: d, title: u, topic: x, ${window}}\n`,
      /重複/,
    ],
    ["題がない", `flows:\n  - {slug: d, topic: x, ${window}}\n`, /title/],
    ["話題が 1 つでない", `flows:\n  - {slug: d, title: t, topic: [x, y], ${window}}\n`, /topic/],
    ["期間がない", "flows:\n  - {slug: d, title: t, topic: x}\n", /window/],
    [
      "期間の終わりが始まりより前",
      "flows:\n  - {slug: d, title: t, topic: x, window: {from: '2026-11-30 00:00', until: '2026-11-29 00:00'}}\n",
      /until は from より後/,
    ],
    [
      "確からしさの下限が範囲の外",
      `flows:\n  - {slug: d, title: t, topic: x, ${window}, min_confidence: 2}\n`,
      /min_confidence/,
    ],
    [
      "予定の時刻が読めない",
      `flows:\n  - {slug: d, title: t, topic: x, ${window}, timetable: [{at: 3pm, until: '15:20', title: z}]}\n`,
      /at/,
    ],
    [
      "together が真偽値でない",
      `flows:\n  - {slug: d, title: t, topic: x, ${window}, timetable: [{at: '15:00', until: '15:20', title: z, together: yes please}]}\n`,
      /together/,
    ],
  ])("%s と EventError になる", (_name, text, message) => {
    expect(() => parseEvent(text)).toThrow(EventError);
    expect(() => parseEvent(text)).toThrow(message);
  });
});

describe("loadEvent", () => {
  it("ファイルがなければ EventError", () => {
    expect(() => loadEvent("/nonexistent/event.yaml")).toThrow(EventError);
  });
});
