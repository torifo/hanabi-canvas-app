import type { RegionId } from './realtime/regions';

export type MoodId = 'sparkle' | 'quiet';

// ムード遷移時間の共有定数 (graphics のグレード補間と audio のイージングで共用)
export const MOOD_TRANSITION_MS = 1200;

export interface MoodProfile {
  id: MoodId;
  bloomStrength: number;
  colorGrade: 'sunset-navy' | 'cyan-darknavy';
  particleSpeed: number;
  lowpassFreq: number | null;
}

export interface GraphicsEngine {
  init(canvas: HTMLCanvasElement): Promise<void>;
  // スクリーン座標 → シーン座標系 (横長ベースイラスト全体を 0-1 とする)。
  // SparkMessage の x, y はこの座標系で送受信する
  toSceneCoords(clientX: number, clientY: number): { x: number; y: number };
  setMood(profile: MoodProfile): void;
  // 火花を放てたら true。常駐の輪の上など、火花にならなかった場合は false
  // （呼び出し側はこの結果を見て気配の送信可否を決める）
  emitSpark(x: number, y: number, charge: number): boolean;
  emitRemoteSpark(x: number, y: number): void;
  beginCharge(x: number, y: number): void;
  endCharge(): number;
  resize(w: number, h: number): void;
  dispose(): void;

  // --- メッセージ花火 ---
  /** その座標が打ち上げ前の玉の上か（クリックで入力欄を開く判定に使う） */
  isShellAt(x: number, y: number): boolean;
  /** 保存済みのメッセージ花火を自分の空へ配置し直す（起動時・画面回転時） */
  setMessages(records: readonly MessageRecord[]): void;
  /** 1発を空いている場所へ咲かせる。玉から昇るのは自分が放ったときだけ */
  bloomMessage(record: MessageRecord, launched: boolean): void;
  /** その座標のメッセージ花火（シーン正規化座標）。触れると文面が読める */
  messageAt(x: number, y: number): MessageRecord | null;
  /** 文面ラベルの「消す」に触れたか。触れていればその花火のID */
  dismissAt(x: number, y: number): string | null;
  /** 黙らせた花火を空から外す */
  removeMessage(id: string): void;
}

export interface SoundEngine {
  init(): Promise<void>;
  setMood(profile: MoodProfile): void;
  playSparkle(): void;
  setMuted(muted: boolean): void;
  dispose(): void;
}

export interface PresenceClient {
  connect(url: string): void;
  sendSpark(x: number, y: number): void;
  onRemoteSpark(cb: (x: number, y: number) => void): void;
  // メッセージ花火。火花と違いスロットリングしない（連投を許容する）
  sendBloom(text: string): void;
  onRemoteBloom(cb: (text: string) => void): void;
  /** ほかの人が同じ空にいるか。つながっていない間は false */
  onPresence(cb: (together: boolean) => void): void;
  setEnabled(enabled: boolean): void;
  dispose(): void;
}

/** 開催の見込み。cancelled / postponed はカウントダウンの対象から外す */
export type HanabiEventStatus = 'announced' | 'provisional' | 'cancelled' | 'postponed';

export interface HanabiEvent {
  id: string;
  name: string;
  prefecture: string;
  /** 開催日時 ISO 8601 (+09:00) */
  date: string;

  // --- 以下は任意。無くても従来どおり動く ---
  /** 都道府県をまたぐ広域のまとまり（例: 東京多摩エリア）。県境で切れない括りを表す */
  area?: string;
  /** 市区町村（例: 府中市） */
  municipality?: string;
  /** 会場（例: 東京競馬場） */
  venue?: string;
  /** 主催者・自治体の公式発表ページ */
  officialUrl?: string;
  /** 未指定は announced として扱う */
  status?: HanabiEventStatus;
  /** 収集元（自動収集で入った場合に付く） */
  source?: string;
  sourceUrl?: string;
  /** 公式発表で人が確認済み。自動収集はこのレコードを上書きしない */
  verified?: boolean;
}

export interface Countdown {
  days: number;
  hours: number;
  minutes: number;
}

export interface HanabiSchedule {
  load(url: string): Promise<HanabiEvent[]>;
  /** 直近の1件。カウントダウンの表示はこの1件だけを使う。地方を渡すとその地方だけから選ぶ */
  nextEvent(now: Date, region?: RegionId): HanabiEvent | null;
  countdown(now: Date, region?: RegionId): Countdown | null;
  /** これから開催される分の一覧。中止・延期は含まない */
  upcoming(now: Date, limit?: number): HanabiEvent[];
}

export interface UIController {
  init(root: HTMLElement): void;
  onMoodChange(cb: (mood: MoodId) => void): void;
  onPresenceToggle(cb: (enabled: boolean) => void): void;
  /** カウントダウンを絞る地方。端末に覚えておき、起動時は前回の地方から始める */
  onRegionChange(cb: (region: RegionId) => void): void;
  currentRegion(): RegionId;
  /** ほかの人が同じ空にいるか。人数は持たない */
  setTogether(together: boolean): void;
  updateCountdown(event: HanabiEvent | null, cd: Countdown | null): void;
}

export interface SparkMessage {
  type: 'spark';
  x: number;
  y: number;
}

// メッセージ花火。座標は含めない — 位置に利用者の意図が乗らないため、
// 受信した各端末が自分の空の空き場所へ咲かせる
export interface BloomMessage {
  type: 'bloom';
  text: string;
}

// 中継から全員へ届く。ほかの人がいるかどうかだけで、人数は送らない
export interface PresenceMessage {
  type: 'presence';
  together: boolean;
}

export type RelayMessage = SparkMessage | BloomMessage;

// 端末内だけに残るメッセージ花火。位置は保存せず起動のたびに配置し直す
export interface MessageRecord {
  id: string;
  text: string;
  at: number;
  mine: boolean;
  dismissed?: boolean;
}

// FR-014: 静かな入口。タップで夜のキャンバスへ遷移し、SoundEngine.init の起点となる
export interface IntroOverlay {
  show(root: HTMLElement): void;
  onEnter(cb: () => void): void;
  dismiss(): Promise<void>;
}
