/**
 * 流れの入力(このリポジトリが書き出し、nostr-flow-page が読むもの)の型。
 * 形は schemas/flow-input-v1.json(nostr-flow-page の schemas/flow-input-v1.json の写し)。
 * 形を変えるときは版を上げ、両方のリポジトリを直す。
 */

export const FLOW_INPUT_VERSION = 1;

/** 投稿の出どころ。tagged = 話題の語かタグを含む、picked = タグなしで拾った、other = 参加者のほかの投稿。 */
export type FlowKind = "tagged" | "picked" | "other";

export interface FlowLaneInput {
  readonly id: string;
  readonly name: string;
  /** 知らないレーンの投稿を入れる先。 */
  readonly default?: boolean;
}

/** 場面(参加者のあいだで同じ話題が急に増えた時間)。 */
export interface FlowMomentInput {
  readonly from: number;
  readonly until: number;
  readonly title: string;
  readonly terms?: readonly string[];
  readonly people?: number;
  readonly planned?: { readonly at: number; readonly title: string } | null;
  readonly together: boolean;
}

export interface FlowScheduleInput {
  readonly from: number;
  readonly until: number;
  readonly title: string;
}

export interface FlowPostInput {
  readonly at: number;
  readonly name?: string | null;
  readonly pubkey?: string;
  readonly avatar?: string | null;
  readonly lane: string;
  readonly content: string;
  readonly warning?: boolean;
  readonly bot?: boolean;
  readonly kind?: FlowKind;
  readonly why?: string;
  readonly marks?: readonly string[];
}

export interface FlowInput {
  readonly version: typeof FLOW_INPUT_VERSION;
  readonly title: string;
  readonly window: { readonly from: number; readonly until: number };
  readonly lanes: readonly FlowLaneInput[];
  readonly moments?: readonly FlowMomentInput[];
  readonly schedule?: readonly FlowScheduleInput[];
  readonly posts: readonly FlowPostInput[];
  readonly row_minutes?: number;
  readonly time_zone?: string;
  readonly skip_empty_rows?: boolean;
  readonly coverage?: string;
  readonly note?: string;
}
