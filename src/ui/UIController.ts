import { REGIONS, isRegionId, type RegionId } from '../realtime/regions';
import type { Countdown, HanabiEvent, MoodId, UIController as UIControllerContract } from '../types';

const REGION_KEY = 'hanabi.region.v1';

/** 出典として名乗れるソースだけを持つ。ここに無いものは表示しない */
const SOURCE_LABELS: Record<string, { name: string; license: string }> = {
  wikipedia: { name: 'ウィキペディア「日本の花火大会一覧」', license: '(CC BY-SA 4.0)' }
};

export class UIController implements UIControllerContract {
  private moodCallbacks: Array<(mood: MoodId) => void> = [];
  private presenceCallbacks: Array<(enabled: boolean) => void> = [];
  private countdownElement: HTMLElement | null = null;
  private eventElement: HTMLElement | null = null;
  private sourceElement: HTMLElement | null = null;
  private noteElement: HTMLElement | null = null;
  private regionCallbacks: Array<(region: RegionId) => void> = [];
  private region: RegionId = readRegion();
  private presenceLabel: HTMLElement | null = null;
  private togetherText: HTMLElement | null = null;

  init(root: HTMLElement): void {
    root.innerHTML = `
      <section class="brand" aria-label="花火と心模様">
        <p class="brand__eyebrow">HANABI CANVAS</p>
        <h1>花火と<br />心模様</h1>
      </section>
      <section class="controls" aria-label="心模様の設定">
        <div class="mood-switch" role="group" aria-label="ムード">
          <button type="button" class="is-active" data-mood="sparkle" aria-pressed="true">高鳴り</button>
          <button type="button" data-mood="quiet" aria-pressed="false">静けさ</button>
        </div>
        <label class="presence-toggle">
          <input type="checkbox" checked />
          <span class="presence-toggle__light" aria-hidden="true"></span>
          <span>誰かの気配</span>
          <span class="sr-only" data-together-text></span>
        </label>
      </section>
      <aside class="countdown">
        <p class="countdown__note">気配の火花は、画面の大きさで届く場所が変わります</p>
        <p class="countdown__label">
          <label class="countdown__region">
            <span class="sr-only">花火の地方</span>
            <select>${REGIONS.map((r) => `<option value="${r.id}">${r.label}</option>`).join('')}</select>
          </label>
          <span>の次の花火まで</span>
        </p>
        <p class="countdown__time" aria-live="polite">静かに探しています</p>
        <p class="countdown__event"></p>
        <p class="countdown__source"></p>
        <p class="countdown__source countdown__credit">音: <a href="https://freesound.org/" target="_blank" rel="noopener noreferrer">Freesound</a> の素材 <span class="countdown__nowrap">(CC0)</span></p>
      </aside>
    `;

    this.countdownElement = root.querySelector('.countdown__time');
    this.eventElement = root.querySelector('.countdown__event');
    this.sourceElement = root.querySelector('.countdown__source');
    this.noteElement = root.querySelector('.countdown__note');
    this.presenceLabel = root.querySelector('.presence-toggle');
    this.togetherText = root.querySelector('[data-together-text]');

    const regionSelect = root.querySelector<HTMLSelectElement>('.countdown__region select');
    if (regionSelect) {
      regionSelect.value = this.region;
      regionSelect.addEventListener('change', () => {
        if (!isRegionId(regionSelect.value)) return;
        this.region = regionSelect.value;
        writeRegion(this.region);
        this.regionCallbacks.forEach((callback) => callback(this.region));
        this.settle();
      });
    }

    const buttons = root.querySelectorAll<HTMLButtonElement>('[data-mood]');
    for (const button of buttons) {
      button.addEventListener('click', () => {
        const mood = button.dataset.mood as MoodId;
        for (const candidate of buttons) {
          const active = candidate === button;
          candidate.classList.toggle('is-active', active);
          candidate.setAttribute('aria-pressed', String(active));
        }
        this.moodCallbacks.forEach((callback) => callback(mood));
      });
    }

    root.querySelector<HTMLInputElement>('.presence-toggle input')?.addEventListener('change', (event) => {
      const enabled = (event.currentTarget as HTMLInputElement).checked;
      // 気配を受け取らないなら、届く場所の注釈も要らない
      if (this.noteElement) this.noteElement.hidden = !enabled;
      this.presenceCallbacks.forEach((callback) => callback(enabled));
    });
  }

  onMoodChange(cb: (mood: MoodId) => void): void {
    this.moodCallbacks.push(cb);
  }

  onPresenceToggle(cb: (enabled: boolean) => void): void {
    this.presenceCallbacks.push(cb);
  }

  onRegionChange(cb: (region: RegionId) => void): void {
    this.regionCallbacks.push(cb);
  }

  currentRegion(): RegionId {
    return this.region;
  }

  setTogether(together: boolean): void {
    if (this.presenceLabel) this.presenceLabel.dataset.together = String(together);
    // 灯りの色と動きだけに頼らず、読み上げでも分かるようにする
    if (this.togetherText) this.togetherText.textContent = together ? '（いま誰かが同じ空を見ています）' : '';
  }

  /** 地方を変えたとき、カウントダウンが入れ替わったと分かるよう静かに浮かび上がらせる */
  private settle(): void {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    for (const element of [this.countdownElement, this.eventElement]) {
      element?.animate(
        [
          { opacity: 0, transform: 'translateY(4px)' },
          { opacity: 1, transform: 'none' }
        ],
        { duration: 420, easing: 'cubic-bezier(.16, 1, .3, 1)' }
      );
    }
  }

  updateCountdown(event: HanabiEvent | null, cd: Countdown | null): void {
    if (!this.countdownElement || !this.eventElement) return;
    if (!event || !cd) {
      this.countdownElement.textContent = 'また次の夜に';
      this.eventElement.textContent = '';
      this.renderSource(null);
      return;
    }
    this.countdownElement.textContent = `${cd.days}日 ${cd.hours}時間 ${cd.minutes}分`;
    // 自動収集した日付は「8月第1土曜」などから計算した推定なので、確定日と区別する
    this.eventElement.replaceChildren(`${event.prefecture}・${event.name}`);
    if (event.status === 'provisional') this.eventElement.append(nowrap('（例年の日程からの見込み）'));
    this.renderSource(event);
  }

  /**
   * 日程の出どころを示す。
   *
   * 収集した日程は再利用が許諾されたソース由来で、CC BY-SA は表示のたびに
   * 出典とライセンスの明示を求める。手で確かめた予定には情報源が無いので、
   * その場合は何も出さない。
   */
  private renderSource(event: HanabiEvent | null): void {
    const element = this.sourceElement;
    if (!element) return;
    element.replaceChildren();

    const url = event?.sourceUrl;
    if (!event || !url) return;

    const label = SOURCE_LABELS[event.source ?? ''] ?? null;
    if (!label) return;

    element.append('日程: ');
    const link = document.createElement('a');
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = label.name;
    element.append(link, ' ', nowrap(label.license));
  }
}

function readRegion(): RegionId {
  try {
    const stored = globalThis.localStorage?.getItem(REGION_KEY);
    return isRegionId(stored) ? stored : 'all';
  } catch {
    return 'all';
  }
}

function writeRegion(region: RegionId): void {
  try {
    globalThis.localStorage?.setItem(REGION_KEY, region);
  } catch {
    // 保存できない端末（プライベートモードなど）では、その場の選択だけ効く
  }
}

function nowrap(text: string): HTMLSpanElement {
  const span = document.createElement('span');
  span.className = 'countdown__nowrap';
  span.textContent = text;
  return span;
}
