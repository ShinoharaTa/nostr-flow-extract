/**
 * コアの書き出しとイベントの定義から、流れのページの入力を作る(nostr-topic-digest の docs/design.md 14.2〜14.4 節)。
 * リレーにもデータベースにも触らない。
 *
 * 載せる投稿の出どころは 3 つ。
 * - tagged: 話題に当たった投稿のうち、話題の語かタグを含むもの。
 * - picked: タグなしで拾った投稿。話題に当たったがタグのないもの(返信など)、参加者が場内の話題(場面)の語を
 *   使った投稿、参加者がレーンの手がかりの語を使った投稿、表示中の投稿への返信。場面の語とレーンの語で拾うのは、
 *   その人が前後 3 時間のうちに話題に当たる投稿をしているときだけ(ふだんの投稿を拾わないため)。
 * - other: 参加者のそのほかの投稿(最初は隠し、絞り込みで見せる)。
 * 参加者は、前後 1 日のあいだにその話題に当たる投稿をした人。除外リストの人と消した投稿は、コアが書き出さない。
 * ボットを自己申告した人(NIP-24)は、場面を数えるときと、タグなしで拾うときに外す。
 */
import type { FlowDefinition } from "../event.js";
import type { ExportData, ExportPost } from "../export/read.js";
import {
  FLOW_INPUT_VERSION,
  type FlowInput,
  type FlowKind,
  type FlowLaneInput,
  type FlowPostInput,
} from "./input.js";
import {
  countBaseline,
  DEFAULT_MOMENT_OPTIONS,
  detectBursts,
  groupMoments,
  type MomentOptions,
} from "./moments.js";

export class ExtractError extends Error {}

/** 参加者を決めるときと、ふだんの語の出やすさを数えるときに、期間の前後に広げる長さ(秒)。 */
export const AROUND_SECONDS = 86_400;

/**
 * タグなしで拾うのは、その人が前後この長さ(秒)のうちに、話題に当たる投稿をしているときだけ。
 * 参加者の多くはふだんから同じタイムラインにいるので、イベントと関係のない日常の投稿を拾わないため。
 */
export const DEFAULT_CONTEXT_SECONDS = 3 * 3600;

export interface ExtractOptions {
  readonly data: ExportData;
  readonly flow: FlowDefinition;
  readonly timeZone?: string;
  readonly moments?: Partial<MomentOptions>;
  /** タグなしで拾うときの、話題に当たる投稿からの前後の長さ(秒)。既定は DEFAULT_CONTEXT_SECONDS。 */
  readonly contextSeconds?: number;
  /**
   * 参加者のほかの投稿(other)を入れるか。既定は入れる(手元で見るとき)。
   * 公開用には入れない。画面で隠していても HTML の中には入ってしまうため。
   */
  readonly includeOther?: boolean;
}

/** 書き出しが、この定義のページを作るのに足りるか(話題が同じで、期間の前後 1 日を含むか)。 */
function check(data: ExportData, flow: FlowDefinition): void {
  const { header } = data;
  if (header.topic.id !== flow.topic) {
    throw new ExtractError(
      `書き出しの話題は ${header.topic.id}、流れのページ ${flow.slug} の話題は ${flow.topic}(同じ話題で書き出す)`,
    );
  }
  const needed = {
    from: flow.window.from - AROUND_SECONDS,
    until: flow.window.until + AROUND_SECONDS,
  };
  if (header.range.from > needed.from || header.range.until < needed.until) {
    throw new ExtractError(
      `書き出しの範囲が足りない。流れのページ ${flow.slug} には、期間の前後 1 日を含む書き出しが要る` +
        "(コアの npm run export に、イベントの定義と同じ --from と --until を渡す)",
    );
  }
}

/** 参加者(前後 1 日のあいだに、その話題に当たる投稿をした人)。 */
export function participants(data: ExportData, flow: FlowDefinition): string[] {
  check(data, flow);
  const from = flow.window.from - AROUND_SECONDS;
  const until = flow.window.until + AROUND_SECONDS;
  const authors = new Set<string>();
  for (const post of data.posts) {
    if (post.created_at < from || post.created_at >= until) continue;
    if (post.match !== null && post.match.confidence >= flow.minConfidence)
      authors.add(post.pubkey);
  }
  return [...authors].sort();
}

/** 取得状況の添え書き(全区間が取れているリレーの数)。どのリレーからも取っていなければ undefined。 */
function coverageNote(data: ExportData, window: FlowDefinition["window"]): string | undefined {
  const length = data.header.bucket_seconds;
  const statuses = new Map<string, Map<number, string>>();
  for (const line of data.coverage) {
    let relay = statuses.get(line.relay);
    if (relay === undefined) {
      relay = new Map();
      statuses.set(line.relay, relay);
    }
    relay.set(line.bucket_start, line.status);
  }
  if (statuses.size === 0) return undefined;
  const firstBucket = window.from - (((window.from % length) + length) % length);
  let complete = 0;
  for (const relay of statuses.values()) {
    let all = true;
    for (let start = firstBucket; start < window.until; start += length) {
      if (relay.get(start) !== "complete") all = false;
    }
    if (all) complete++;
  }
  return `リレー ${statuses.size} 本中 ${complete} 本が全区間`;
}

export function extractFlow(options: ExtractOptions): FlowInput {
  const { data, flow } = options;
  check(data, flow);
  const topic = data.header.topic;
  const window = flow.window;
  const momentOptions: MomentOptions = {
    ...DEFAULT_MOMENT_OPTIONS,
    exclude: topic.include,
    ...options.moments,
  };

  const lanes: FlowLaneInput[] =
    topic.lanes.length > 0
      ? topic.lanes.map((lane) => ({ id: lane.id, name: lane.name, default: lane.default }))
      : [{ id: topic.id, name: topic.name, default: true }];
  const laneIds = new Set(lanes.map((lane) => lane.id));
  const fallback = (lanes.find((lane) => lane.default === true) ?? lanes[0])?.id ?? topic.id;

  const people = new Set(participants(data, flow));
  const isBot = (pubkey: string) => data.profiles.get(pubkey)?.bot === true;
  const inWindow = (post: ExportPost) =>
    post.created_at >= window.from && post.created_at < window.until;
  const around = (post: ExportPost) =>
    post.created_at >= window.from - AROUND_SECONDS &&
    post.created_at < window.until + AROUND_SECONDS;
  const matched = (post: ExportPost) =>
    post.match !== null && post.match.confidence >= flow.minConfidence;

  const rows = data.posts.filter((post) => inWindow(post) && people.has(post.pubkey));

  // 人ごとの、話題に当たる投稿の時刻(タグなしで拾うときの手がかり)。
  const contextSeconds = options.contextSeconds ?? DEFAULT_CONTEXT_SECONDS;
  const topicTimes = new Map<string, number[]>();
  for (const post of data.posts) {
    if (!around(post) || !matched(post)) continue;
    const list = topicTimes.get(post.pubkey);
    if (list === undefined) topicTimes.set(post.pubkey, [post.created_at]);
    else list.push(post.created_at);
  }
  /** その人が、at の前後 contextSeconds のうちに話題に当たる投稿をしているか。 */
  const engaged = (pubkey: string, at: number) =>
    (topicTimes.get(pubkey) ?? []).some((time) => Math.abs(time - at) <= contextSeconds);

  // 場面: 参加者(ボットを自己申告した人を除く)の、話題に当たる投稿の前後の投稿で、語の急な増え方を数える。
  const baseline = countBaseline(
    data.posts.filter(around).map((post) => post.content),
    momentOptions.exclude,
  );
  const speakers = rows.filter(
    (post) => !isBot(post.pubkey) && engaged(post.pubkey, post.created_at),
  );
  const bursts = detectBursts(
    speakers.map((post) => ({
      id: post.id,
      author: post.pubkey,
      at: post.created_at,
      content: post.content,
    })),
    baseline,
    momentOptions,
  );
  const moments = groupMoments(bursts, flow.timetable, momentOptions);
  const burstOf = new Map<string, string>();
  for (const burst of bursts) {
    for (const id of burst.posts) if (!burstOf.has(id)) burstOf.set(id, burst.label);
  }

  // 出どころを決める。
  const classified = new Map<
    string,
    { kind: FlowKind; why: string; marks: string[]; lane: string }
  >();
  for (const post of rows) {
    const match = matched(post) ? post.match : null;
    const byTerms = post.lane_term;
    const lane =
      match?.lane !== null && match?.lane !== undefined && laneIds.has(match.lane)
        ? match.lane
        : (byTerms?.lane ?? fallback);
    if (match !== null) {
      const tagged = post.terms.length > 0;
      classified.set(post.id, {
        kind: tagged ? "tagged" : "picked",
        why: tagged ? "" : match.reason.trim() || "話題に当たった",
        marks: [],
        lane,
      });
      continue;
    }
    const pickable = !isBot(post.pubkey) && engaged(post.pubkey, post.created_at);
    const burst = pickable ? burstOf.get(post.id) : undefined;
    if (burst !== undefined) {
      classified.set(post.id, {
        kind: "picked",
        why: `場内の話題「${burst}」`,
        marks: [burst],
        lane,
      });
    } else if (byTerms !== null && pickable) {
      classified.set(post.id, {
        kind: "picked",
        why: `「${byTerms.term}」`,
        marks: [byTerms.term],
        lane,
      });
    } else {
      classified.set(post.id, { kind: "other", why: "", marks: [], lane });
    }
  }
  // 表示中の投稿への返信と引用も拾う(返信先が見えていれば、話のつながりが分かるため)。
  for (let pass = 0; pass < 3; pass++) {
    let grew = false;
    for (const post of rows) {
      const entry = classified.get(post.id);
      if (entry === undefined || entry.kind !== "other" || isBot(post.pubkey)) continue;
      const parents = [...post.reply, ...post.root, ...post.quote];
      if (
        parents.some((id) => {
          const parent = classified.get(id);
          return parent !== undefined && parent.kind !== "other";
        })
      ) {
        classified.set(post.id, { ...entry, kind: "picked", why: "表示中の投稿への返信" });
        grew = true;
      }
    }
    if (!grew) break;
  }

  const includeOther = options.includeOther ?? true;
  const posts: FlowPostInput[] = rows
    .filter((post) => includeOther || classified.get(post.id)?.kind !== "other")
    .map((post) => {
      const entry = classified.get(post.id) as {
        kind: FlowKind;
        why: string;
        marks: string[];
        lane: string;
      };
      const profile = data.profiles.get(post.pubkey);
      return {
        at: post.created_at,
        name: profile?.name ?? null,
        pubkey: post.pubkey,
        avatar: profile?.picture ?? null,
        lane: entry.lane,
        content: post.content,
        warning: post.warning,
        bot: isBot(post.pubkey),
        kind: entry.kind,
        why: entry.why,
        marks: entry.marks,
      };
    });

  const coverage = coverageNote(data, window);

  return {
    version: FLOW_INPUT_VERSION,
    title: flow.title,
    window: { from: window.from, until: window.until },
    lanes,
    moments: moments.map((moment) => ({
      from: moment.from,
      until: moment.until,
      title:
        moment.together && moment.schedule !== null
          ? moment.schedule.title
          : `場内の話題 ${moment.labels
              .slice(0, 2)
              .map((label) => `「${label}」`)
              .join("")}`,
      terms: [...moment.labels],
      people: moment.people.length,
      planned:
        moment.schedule === null
          ? null
          : { at: moment.schedule.from, title: moment.schedule.title },
      together: moment.together,
    })),
    schedule: flow.timetable.map((entry) => ({
      from: entry.from,
      until: entry.until,
      title: entry.title,
    })),
    posts,
    // 何日にもわたるページで、投稿のない夜中の行が長く続かないようにする。
    skip_empty_rows: true,
    ...(options.timeZone === undefined ? {} : { time_zone: options.timeZone }),
    ...(coverage === undefined ? {} : { coverage }),
  };
}
