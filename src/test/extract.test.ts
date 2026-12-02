import { readFileSync } from "node:fs";
import { Ajv } from "ajv";
import { beforeEach, describe, expect, it } from "vitest";
import type { FlowDefinition } from "../event.js";
import type {
  ExportCoverage,
  ExportData,
  ExportPost,
  ExportProfile,
  ExportTopic,
} from "../export/read.js";
import { ExtractError, extractFlow, participants } from "../flow/extract.js";

const LEN = 1800;
const B = 1_800_000_000; // 2027-01-15 17:00:00 JST
const DAY = 86_400;
const id = (n: number) => n.toString(16).padStart(64, "0");
const person = (n: number) => (0xa000 + n).toString(16).padStart(64, "0");
const ALICE = person(1);
const BOB = person(2);
const CAROL = person(3);
const DAVE = person(4);
const STRANGER = person(99);

const TOPIC: ExportTopic = {
  id: "nostrasia",
  version: 1,
  name: "Nostrasia",
  description: "",
  include: ["nostrasia"],
  exclude: [],
  lanes: [
    { id: "talk", name: "発表", description: "", default: false, include: ["LT"] },
    { id: "meet", name: "交流", description: "", default: false, include: ["名刺"] },
    { id: "venue", name: "ひとこと", description: "", default: true, include: [] },
  ],
};
const FLOW: FlowDefinition = {
  slug: "day",
  title: "当日の流れ",
  topic: "nostrasia",
  window: { from: B, until: B + 3600 },
  minConfidence: 0.5,
  timetable: [{ from: B + 1200, until: B + 2400, title: "じゃんけん zap タイム", together: true }],
};

const flowInputSchema = JSON.parse(
  readFileSync(new URL("../../schemas/flow-input-v1.json", import.meta.url), "utf8"),
);
const validateFlowInput = new Ajv({ allErrors: true }).compile(flowInputSchema);

let posts: ExportPost[];
let profiles: Map<string, ExportProfile>;
let coverage: ExportCoverage[];
let serial = 1;

beforeEach(() => {
  posts = [];
  profiles = new Map();
  coverage = [];
  serial = 1;
});

/**
 * 書き出しの投稿を 1 件足す。match を渡すと、その話題に当たった投稿にする。返り値はイベント ID。
 * 話題の語とレーンの語の判定はコアが済ませて書き出すので、ここでは見本として単純な含み方で決める。
 */
function add(
  pubkey: string,
  seconds: number,
  content: string,
  match: { confidence?: number; lane?: string | null; reason?: string } | null = null,
  tags: string[][] = [],
  topic: ExportTopic = TOPIC,
): string {
  const eventId = id(serial++);
  const marked = tags.filter((tag) => tag[0] === "e");
  const root = marked.find((tag) => tag[3] === "root")?.[1];
  const reply = marked.find((tag) => tag[3] === "reply")?.[1] ?? root;
  const hashtags = tags.filter((tag) => tag[0] === "t").map((tag) => (tag[1] ?? "").toLowerCase());
  const text = content.toLowerCase();
  const has = (term: string) =>
    text.includes(term.toLowerCase()) || hashtags.some((tag) => tag.includes(term.toLowerCase()));
  const lane = topic.lanes.find((candidate) => candidate.include.some(has));
  posts.push({
    type: "post",
    id: eventId,
    pubkey,
    created_at: B + seconds,
    content,
    warning: tags.some((tag) => tag[0] === "content-warning"),
    reply: reply === undefined ? [] : [reply],
    root: root === undefined ? [] : [root],
    quote: tags.filter((tag) => tag[0] === "q").map((tag) => tag[1] as string),
    hashtags,
    match:
      match === null
        ? null
        : {
            confidence: match.confidence ?? 0.9,
            lane: match.lane ?? null,
            reason: match.reason ?? "",
            topic_version: 1,
          },
    terms: topic.include.filter(has),
    lane_term:
      lane === undefined ? null : { lane: lane.id, term: lane.include.find(has) as string },
  });
  return eventId;
}

function data(topic: ExportTopic = TOPIC): ExportData {
  return {
    header: {
      type: "header",
      format: "nostr-topic-digest/export",
      version: 1,
      exported_at: B + 3 * DAY,
      window: { from: B, until: B + 3600 },
      range: { from: B - 2 * DAY, until: B + 2 * DAY },
      bucket_seconds: LEN,
      topic,
    },
    coverage,
    profiles,
    posts: [...posts].sort((a, b) => a.created_at - b.created_at || a.id.localeCompare(b.id)),
  };
}

const build = (flow = FLOW, topic = TOPIC) =>
  extractFlow({ data: data(topic), flow, timeZone: "Asia/Tokyo" });
const summary = (input: ReturnType<typeof build>) =>
  input.posts.map((post) => [post.content, post.kind, post.lane, post.why]);

describe("extractFlow: 出どころ", () => {
  it("話題の語かタグを含む投稿は tagged、含まない判定済みの投稿は picked(理由は判定の理由)", () => {
    const root = add(ALICE, 60, "nostrasia 会場ついた", { lane: "venue" });
    add(BOB, 90, "会場ついた", { lane: "venue" }, [["t", "Nostrasia2026"]]);
    add(CAROL, 120, "いいな", { reason: "当たった投稿への返信", lane: null }, [
      ["e", root, "", "root"],
    ]);

    expect(summary(build())).toEqual([
      ["nostrasia 会場ついた", "tagged", "venue", ""],
      ["会場ついた", "tagged", "venue", ""],
      ["いいな", "picked", "venue", "当たった投稿への返信"],
    ]);
  });

  it("参加者のほかの投稿は other。レーンの手がかりの語を含めば picked にして、その語を目立たせる", () => {
    add(ALICE, 60, "nostrasia", { lane: "venue" });
    add(ALICE, 120, "LT はじまった");
    add(ALICE, 180, "名刺どこいった");
    add(ALICE, 240, "晩ごはん");
    add(STRANGER, 300, "LT はじまった(参加者でない人)");

    const input = build();
    expect(summary(input)).toEqual([
      ["nostrasia", "tagged", "venue", ""],
      ["LT はじまった", "picked", "talk", "「LT」"],
      ["名刺どこいった", "picked", "meet", "「名刺」"],
      ["晩ごはん", "other", "venue", ""],
    ]);
    expect(input.posts[1]?.marks).toEqual(["LT"]);
  });

  it("参加者は、前後 1 日のあいだにその話題に当たる投稿をした人", () => {
    add(ALICE, -DAY + 60, "前の日の nostrasia", { lane: "venue" });
    add(BOB, 2 * DAY - 1, "2 日後の nostrasia", { lane: "venue" });
    add(ALICE, 60, "当日の LT");
    add(BOB, 60, "当日の LT");
    // ALICE は参加者なので載る(BOB は載らない)。話題の投稿から 3 時間より離れているので、タグなしでは拾わない。
    expect(summary(build())).toEqual([["当日の LT", "other", "talk", ""]]);
    expect(participants(data(), FLOW)).toEqual([ALICE]);
  });

  it("タグなしで拾うのは、その人が前後 3 時間のうちに話題に当たる投稿をしているときだけ", () => {
    add(ALICE, 3 * 3600 + 120, "nostrasia 会場ついた", { lane: "venue" });
    add(ALICE, 60, "LT の準備(3 時間と 1 分まえ)");
    add(ALICE, 120, "LT の準備(ちょうど 3 時間まえ)");
    add(ALICE, 6 * 3600 + 120, "LT おわった(ちょうど 3 時間あと)");
    // 期間の外にはみ出す投稿は載らないので、期間を広げて確かめる。
    const flow = { ...FLOW, window: { from: B, until: B + 8 * 3600 } };
    expect(summary(build(flow))).toEqual([
      ["LT の準備(3 時間と 1 分まえ)", "other", "talk", ""],
      ["LT の準備(ちょうど 3 時間まえ)", "picked", "talk", "「LT」"],
      ["nostrasia 会場ついた", "tagged", "venue", ""],
      ["LT おわった(ちょうど 3 時間あと)", "picked", "talk", "「LT」"],
    ]);
    // 前後の長さは変えられる。
    const narrow = extractFlow({ data: data(), flow, contextSeconds: 3600 });
    expect(narrow.posts.filter((post) => post.kind === "picked")).toEqual([]);
  });

  it("表示中の投稿への返信と引用は picked にする(返信の返信もたどる)", () => {
    add(ALICE, 0, "nostrasia", { lane: "venue" });
    const shown = add(ALICE, 60, "LT はじまった");
    const reply = add(BOB, 120, "それな", null, [["e", shown, "", "root"]]);
    add(BOB, 0, "nostrasia", { lane: "venue" });
    add(ALICE, 180, "ほんとに", null, [
      ["e", reply, "", "reply"],
      ["e", shown, "", "root"],
    ]);
    add(BOB, 240, "これ見て", null, [["q", shown]]);
    add(ALICE, 300, "関係ない話");

    expect(summary(build()).slice(3)).toEqual([
      ["それな", "picked", "venue", "表示中の投稿への返信"],
      ["ほんとに", "picked", "venue", "表示中の投稿への返信"],
      ["これ見て", "picked", "venue", "表示中の投稿への返信"],
      ["関係ない話", "other", "venue", ""],
    ]);
  });

  it("ボットを自己申告した人の投稿は、話題に当たっていれば載せて印を付け、タグなしでは拾わない", () => {
    profiles.set(ALICE, {
      type: "profile",
      pubkey: ALICE,
      name: "まとめ",
      picture: "https://img.example/b.png",
      bot: true,
    });
    add(ALICE, 60, "nostrasia のまとめ", { lane: "venue" });
    add(ALICE, 120, "LT のまとめ");
    const input = build();
    expect(
      input.posts.map((post) => [post.content, post.kind, post.bot, post.name, post.avatar]),
    ).toEqual([
      ["nostrasia のまとめ", "tagged", true, "まとめ", "https://img.example/b.png"],
      ["LT のまとめ", "other", true, "まとめ", "https://img.example/b.png"],
    ]);
  });

  it("公開用(includeOther: false)には、参加者のほかの投稿を入れない", () => {
    add(ALICE, 60, "nostrasia", { lane: "venue" });
    add(ALICE, 120, "LT はじまった");
    add(ALICE, 240, "晩ごはん");
    const published = extractFlow({ data: data(), flow: FLOW, includeOther: false });
    expect(published.posts.map((post) => [post.content, post.kind])).toEqual([
      ["nostrasia", "tagged"],
      ["LT はじまった", "picked"],
    ]);
  });

  it("確からしさが下限より低い判定は、当たっていないものとして扱う", () => {
    add(ALICE, 0, "nostrasia", { lane: "venue" });
    add(ALICE, 60, "たぶん関係ある", { confidence: 0.4, lane: "talk" });
    // 下限より低い判定は使わないので、レーンも判定のものではなく、手がかりの語か default になる。
    expect(summary(build())[1]).toEqual(["たぶん関係ある", "other", "venue", ""]);
  });

  it("期間の外の投稿は載せない(消した投稿と除外リストの人の投稿は、コアが書き出さない)", () => {
    add(ALICE, 10, "残る nostrasia", { lane: "venue" });
    add(ALICE, -1, "期間の前 nostrasia", { lane: "venue" });
    add(ALICE, 3600, "期間の終わりちょうど nostrasia", { lane: "venue" });
    expect(build().posts.map((post) => post.content)).toEqual(["残る nostrasia"]);
  });

  it("閲覧注意のタグ(NIP-36)が付いた投稿に印を付ける", () => {
    add(ALICE, 10, "ふつう nostrasia", { lane: "talk" });
    add(ALICE, 20, "隠す nostrasia", { lane: "talk" }, [["content-warning", "理由"]]);
    add(ALICE, 30, "理由なし nostrasia", { lane: "talk" }, [["content-warning"]]);
    expect(build().posts.map((post) => post.warning)).toEqual([false, true, true]);
  });
});

describe("extractFlow: 場面", () => {
  function crowd() {
    for (const who of [ALICE, BOB, CAROL, DAVE]) add(who, 0, "nostrasia", { lane: "venue" });
    // ふだんの雑談(参加者でない人。語の出やすさの基準になる)。実際は前後 1 日の数千件になるので、それに近づける。
    for (let i = 0; i < 2000; i++) {
      add(
        person(200 + (i % 30)),
        -DAY + i * 80,
        `今日は${["いい天気", "眠い", "仕事", "ごはん"][i % 4]}ですね`,
      );
    }
    // 当日の参加者の雑談。
    for (let i = 0; i < 20; i++) {
      // ふだんの投稿と同じ言い回しにする(同じ文を 4 人が書くと、それ自体が場面になるため)。
      add(
        [ALICE, BOB, CAROL, DAVE][i % 4] as string,
        60 + i * 170,
        `今日は${["いい天気", "眠い", "仕事", "ごはん"][i % 4]}ですね`,
      );
    }
    // 予定(20 分)より 7 分あとに、4 人が同じ語を使う。
    add(ALICE, 1620, "のすあじじゃんけん勝者決定!");
    add(BOB, 1650, "じゃんけんで3位");
    add(CAROL, 1700, "じゃんけん2位だった");
    add(DAVE, 1760, "ジャンケン大会1位");
  }

  it("参加者のあいだで急に増えた語から場面を見つけ、予定に当てて、1 本に交わらせる", () => {
    crowd();
    const input = build();
    expect(input.moments).toEqual([
      {
        from: B + 1620,
        until: B + 1760,
        title: "じゃんけん zap タイム",
        terms: ["じゃんけん"],
        people: 4,
        planned: { at: B + 1200, title: "じゃんけん zap タイム" },
        together: true,
      },
    ]);
    expect(input.schedule).toEqual([
      { from: B + 1200, until: B + 2400, title: "じゃんけん zap タイム" },
    ]);
  });

  it("場面の語を使った参加者の投稿は、タグがなくても拾い、その語を目立たせる", () => {
    crowd();
    const picked = build().posts.filter((post) => post.why?.startsWith("場内の話題"));
    expect(picked.map((post) => [post.content, post.kind, post.why, post.marks])).toEqual([
      ["のすあじじゃんけん勝者決定!", "picked", "場内の話題「じゃんけん」", ["じゃんけん"]],
      ["じゃんけんで3位", "picked", "場内の話題「じゃんけん」", ["じゃんけん"]],
      ["じゃんけん2位だった", "picked", "場内の話題「じゃんけん」", ["じゃんけん"]],
      ["ジャンケン大会1位", "picked", "場内の話題「じゃんけん」", ["じゃんけん"]],
    ]);
  });

  it("ボットを自己申告した人は、場面の人数に数えない", () => {
    crowd();
    profiles.set(DAVE, { type: "profile", pubkey: DAVE, name: "bot", picture: null, bot: true });
    expect(build().moments).toEqual([]);
  });

  it("予定のない場面は、話題の語を見出しにし、6 人に届かなければ交わらせない", () => {
    crowd();
    const input = build({ ...FLOW, timetable: [] });
    expect(input.moments).toMatchObject([
      { title: "場内の話題 「じゃんけん」", people: 4, planned: null, together: false },
    ]);
  });
});

describe("extractFlow: 添え書きと誤り", () => {
  const status = (relay: string, start: number, value: ExportCoverage["status"]) =>
    coverage.push({ type: "coverage", relay, bucket_start: start, status: value });

  it("取得状況を、期間の区間がすべて取れているリレーの数で添える", () => {
    status("wss://a.example", B - LEN, "missing");
    status("wss://a.example", B, "complete");
    status("wss://a.example", B + LEN, "complete");
    status("wss://b.example", B, "partial");
    status("wss://b.example", B + LEN, "complete");
    expect(build().coverage).toBe("リレー 2 本中 1 本が全区間");
  });

  it("まだどのリレーからも取っていなければ、取得状況は添えない", () => {
    expect(build().coverage).toBeUndefined();
  });

  it("レーンを決めていない話題は、話題の名前のレーン 1 本にする", () => {
    const topic = { ...TOPIC, lanes: [] };
    add(ALICE, 10, "nostrasia", { lane: null }, [], topic);
    const input = build(FLOW, topic);
    expect(input.lanes).toEqual([{ id: "nostrasia", name: "Nostrasia", default: true }]);
    expect(input.posts[0]?.lane).toBe("nostrasia");
  });

  it("書き出しの話題が違うもの、前後 1 日を含まない書き出しは誤りにする", () => {
    expect(() => build({ ...FLOW, topic: "other" })).toThrow(ExtractError);
    expect(() => build({ ...FLOW, topic: "other" })).toThrow(/書き出しの話題は nostrasia/);
    const late = { ...FLOW, window: { from: B + DAY, until: B + DAY + 3600 } };
    expect(() => build(late)).toThrow(/前後 1 日を含む書き出し/);
  });

  it("書き出す入力は schemas/flow-input-v1.json に合う", () => {
    profiles.set(ALICE, { type: "profile", pubkey: ALICE, name: null, picture: null, bot: false });
    add(ALICE, 60, "nostrasia", { lane: "venue" });
    add(ALICE, 120, "LT はじまった");
    status("wss://a.example", B, "complete");
    const input = JSON.parse(JSON.stringify(build()));
    expect(validateFlowInput(input), JSON.stringify(validateFlowInput.errors)).toBe(true);
    expect(input.version).toBe(1);
  });
});
