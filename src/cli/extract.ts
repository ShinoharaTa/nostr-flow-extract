import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { parseArgs } from "node:util";
import { EventError, loadEvent } from "../event.js";
import { ExportError, loadExport } from "../export/read.js";
import { ExtractError, extractFlow } from "../flow/extract.js";
import { UsageError } from "./args.js";

const USAGE = `使い方: npm run extract -- --export <jsonl> --event <yaml> [--flow <slug>] --out <json> [--publish]

コアの書き出し(nostr-topic-digest の npm run export)とイベントの定義から、流れのページの入力を JSON に書き出す
(形は schemas/flow-input-v1.json)。HTML にするのは nostr-flow-page の npm run page。
リレーにもデータベースにも触らない。

  --export <jsonl>    コアの書き出し。イベントの定義と同じ話題・期間で、前後 1 日を含めて書き出したもの
  --event <yaml>      イベントの定義(例: events/nostrasia-2026.yaml)
  --flow <slug>       イベントの定義の flows のうち作るもの。1 つしかなければ省ける
  --out <json>        書き出す先
  --publish           公開用に書き出す。参加者のほかの投稿を入れない(画面で隠していても HTML の中には入ってしまうため)
  --help              この説明を出す`;

function main(): number {
  const { values } = parseArgs({
    options: {
      export: { type: "string" },
      event: { type: "string" },
      flow: { type: "string" },
      out: { type: "string" },
      publish: { type: "boolean", default: false },
      help: { type: "boolean", default: false },
    },
  });
  if (values.help) {
    console.log(USAGE);
    return 0;
  }
  if (values.export === undefined) throw new UsageError("--export でコアの書き出しを指定する");
  if (values.event === undefined) throw new UsageError("--event でイベントの定義を指定する");
  if (values.out === undefined) throw new UsageError("--out で書き出す先を指定する");

  const flows = loadEvent(values.event);
  const slugs = flows.map((flow) => flow.slug).join("、");
  const flow =
    values.flow === undefined
      ? flows.length === 1
        ? flows[0]
        : undefined
      : flows.find((candidate) => candidate.slug === values.flow);
  if (flow === undefined) {
    throw new UsageError(
      values.flow === undefined
        ? `--flow で流れのページを選ぶ(イベントの定義にあるのは ${slugs})`
        : `--flow ${values.flow} はイベントの定義にない(あるのは ${slugs})`,
    );
  }

  const data = loadExport(values.export);
  const input = extractFlow({ data, flow, includeOther: !values.publish });
  mkdirSync(dirname(values.out), { recursive: true });
  writeFileSync(values.out, `${JSON.stringify(input, null, 2)}\n`);

  const count = (kind: string) => input.posts.filter((post) => post.kind === kind).length;
  const moments = input.moments ?? [];
  const together = moments.filter((moment) => moment.together).length;
  console.log(
    `${values.out}: 投稿 ${input.posts.length} 件(タグ・語あり ${count("tagged")}、タグなしで拾った ${count("picked")}、参加者のほかの投稿 ${count("other")})、レーン ${input.lanes.length} 本、場面 ${moments.length} 個(うち 1 本に交わる時間 ${together} 個)`,
  );
  return 0;
}

try {
  process.exitCode = main();
} catch (error) {
  if (
    error instanceof UsageError ||
    error instanceof EventError ||
    error instanceof ExportError ||
    error instanceof ExtractError
  ) {
    console.error(error.message);
    process.exitCode = 2;
  } else if (error instanceof TypeError && "code" in error) {
    // parseArgs が知らないオプションなどで投げる。
    console.error(`${error.message}\n\n${USAGE}`);
    process.exitCode = 2;
  } else {
    throw error;
  }
}
