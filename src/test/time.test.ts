import { describe, expect, it } from "vitest";
import { parseLocalTime } from "../time.js";

describe("parseLocalTime", () => {
  it("マシンの時間帯の時刻として読む", () => {
    const ts = parseLocalTime("2026-11-29 08:00") as number;
    const date = new Date(ts * 1000);
    expect([date.getFullYear(), date.getMonth() + 1, date.getDate(), date.getHours()]).toEqual([
      2026, 11, 29, 8,
    ]);
  });

  it("日付と時刻のあいだは T でもよく、前後の空白は無視する", () => {
    expect(parseLocalTime(" 2026-11-29T08:00 ")).toBe(parseLocalTime("2026-11-29 08:00"));
  });

  it("形が違うもの、ありえない日時は null", () => {
    for (const text of [
      "",
      "2026-11-29",
      "08:00",
      "2026/11/29 08:00",
      "2026-13-01 00:00",
      "2026-11-31 00:00",
      "2026-11-29 24:00",
    ]) {
      expect(parseLocalTime(text), text).toBeNull();
    }
  });
});
