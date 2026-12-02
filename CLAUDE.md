# nostr-flow-extract

コア(nostr-topic-digest)の書き出しとイベントの定義から、流れのページに載せる投稿を決め、流れの入力(JSON)を書き出すコマンド。
参加者のあいだで急に増えた語(場面)を見つけ、タイムテーブルを参考に、レーンが 1 本に交わる時間を決める。LLM は使わない。

2026-12-02 に nostr-topic-digest(コミット 2a3a9c1)から分けた。それより前の履歴はそちらにある。

## 3 つのリポジトリ

| リポジトリ | 役目 |
| --- | --- |
| nostr-topic-digest | 分類のコア。収集、保存、判定、話題とレーンの定義。`npm run export` で話題の書き出し(JSON Lines)を出す |
| nostr-flow-extract(ここ) | 書き出しとイベントの定義から、場面を見つけ、載せる投稿を決めて、流れの入力(JSON)を出す |
| nostr-flow-page | 流れの入力から HTML を書き出し、Pages に置く |

このリポジトリは、リレーにもデータベースにも触らない。読むのはコアの書き出しとイベントの定義だけ。

## まず読むもの

- nostr-topic-digest の `docs/design.md` 14 章: 流れのページの目的、載せる投稿(14.2 節)、レーン(14.3 節)、場面と 1 本に交わる時間(14.4 節)。
- [schemas/export-v1.json](schemas/export-v1.json): 受け取る書き出しの形(コアの `schemas/export-v1.json` の写し)。
- [schemas/flow-input-v1.json](schemas/flow-input-v1.json): 書き出す流れの入力の形(nostr-flow-page の `schemas/flow-input-v1.json` の写し)。
- [events/nostrasia-2026.yaml](events/nostrasia-2026.yaml): イベントの定義の例。

## 約束事

- 会話・コメント・コミットメッセージは日本語。
- 書き出しと流れの入力の形は、ほかのリポジトリとの約束。変えるときは版を上げ、相手のリポジトリと写しの両方を直す。
- 話題とレーン(手がかりの語)はコアが持つ。語やタグを含むか、レーンの語に当たるかもコアが判定して書き出す。ここに語の判定の処理を写さない。
- イベントごとの違いは `events/<名前>.yaml`(題、話題の id、期間、予定。秘密は入れないのでコミットする)に持たせ、コードはイベントによらない形に保つ。
- 投稿の本文は他人が書いた文字列として扱う。書き換えない、要約しない。
- 「直った」「動いた」と報告する前に実際に動かし、何をどう確かめたかを書く。確かめていないものは未確認と書く。数字は実際に数えた値だけを書く。
- 書き出しと流れの入力(他人の投稿がそのまま入る)は `data/` に置き、コミットしない。
- commit と push は頼まれたときだけ行う。
- 1 つの変更は小さく。テストが通ってから次へ進む。

## 置いてあるもの

- `src/export/read.ts`: コアの書き出しを読み、1 行ずつ形を確かめる。
- `src/event.ts`: イベントの定義(`flows`: slug、題、話題、期間、確からしさの下限、タイムテーブル)を読む。`src/time.ts` が「2026-11-29 08:00」の形の時刻の読み取り。
- `src/flow/`: `terms.ts` と `moments.ts` が場面(参加者のあいだで急に増えた語)の見つけ方、`extract.ts` が参加者・出どころ(tagged / picked / other)・場面から流れの入力を作る処理、`input.ts` が流れの入力の型。
- `src/cli/extract.ts`: コマンドの入口。
- `src/test/`: テスト(vitest)。

## コマンド

- `npm test`、`npm run typecheck`、`npm run lint`(`npm run format` で整形)、`npm run build`。
- `npm run extract -- --export data/export/nostrasia-2026.jsonl --event events/nostrasia-2026.yaml --publish --out data/flow/nostrasia-2026.json`: 流れの入力を書き出す。`--publish` を付けると、参加者のほかの投稿を入れない(公開用。画面で隠していても HTML の中には入ってしまうため)。
- 書き出しはコアで作る: nostr-topic-digest で `npm run export -- --config events/nostrasia-2026.yaml --topic nostrasia --from "2026-11-28 12:00" --until "2026-11-30 12:00" --out data/export/nostrasia-2026.jsonl`(期間はイベントの定義と同じにする。前後 1 日は既定で含まれる)。
- HTML にするのは nostr-flow-page: `npm run page -- --input <流れの入力> --out data/site/nostrasia-2026/index.html`。
