/**
 * 横にスライドして選ぶセレクタ。
 * - 指でスライドすると、中央に来たカードが選ばれる (止まってから確定)
 * - カードをタップすると、そのカードが中央に来て選ばれる
 */
export interface CarouselItem<T> {
  value: T;
  html: string;
}

export type CarouselAlign = "center" | "start";

export class Carousel<T extends string | number> {
  private els: HTMLButtonElement[] = [];
  private current: T;
  private settleTimer = 0;
  private raf = 0;

  constructor(
    private host: HTMLElement,
    private items: CarouselItem<T>[],
    initial: T,
    private onPick: (v: T) => void,
    private align: CarouselAlign = "center",
  ) {
    this.current = initial;
    host.classList.add("car");
    // start: 選択中のカードを左端に揃える (先頭の左に空白ができない)
    if (align === "start") host.classList.add("car-start");
    items.forEach((it, i) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "car-item";
      b.innerHTML = it.html;
      b.addEventListener("click", () => this.pick(i));
      host.appendChild(b);
      this.els.push(b);
    });
    host.addEventListener("scroll", () => {
      if (this.raf) return;
      this.raf = requestAnimationFrame(() => {
        this.raf = 0;
        this.mark(this.nearest());
      });
      clearTimeout(this.settleTimer);
      this.settleTimer = window.setTimeout(() => this.settle(), 140);
    }, { passive: true });
    this.mark(this.indexOf(initial));
  }

  get value(): T {
    return this.current;
  }

  /** 外から値を合わせる (コールバックは呼ばない) */
  setValue(v: T, instant = true): void {
    this.current = v;
    const i = this.indexOf(v);
    this.mark(i);
    this.scrollToIndex(i, instant);
  }

  /** 条件に合うカードを「未解放」の見た目にする */
  markLocked(isLocked: (v: T) => boolean): void {
    this.items.forEach((it, i) => this.els[i].classList.toggle("locked", isLocked(it.value)));
  }

  /** カードの中身だけ差し替える (スクロール位置は保つ) */
  refresh(html: (v: T) => string): void {
    this.items.forEach((it, i) => {
      it.html = html(it.value);
      this.els[i].innerHTML = it.html;
    });
  }

  private indexOf(v: T): number {
    return Math.max(0, this.items.findIndex((it) => it.value === v));
  }

  /** 選択位置 (中央揃えなら中心、先頭揃えなら左端) とカードの距離 */
  private offset(r: DOMRect, hr: DOMRect): number {
    return this.align === "center" ? r.left + r.width / 2 - (hr.left + hr.width / 2) : r.left - hr.left;
  }

  private nearest(): number {
    const hr = this.host.getBoundingClientRect();
    let best = 0;
    let bestD = Infinity;
    this.els.forEach((el, i) => {
      const d = Math.abs(this.offset(el.getBoundingClientRect(), hr));
      if (d < bestD) { bestD = d; best = i; }
    });
    return best;
  }

  private mark(idx: number): void {
    this.els.forEach((el, i) => el.classList.toggle("on", i === idx));
  }

  private scrollToIndex(i: number, instant: boolean): void {
    const el = this.els[i];
    if (!el || this.host.clientWidth === 0) return;
    const delta = this.offset(el.getBoundingClientRect(), this.host.getBoundingClientRect());
    if (Math.abs(delta) < 1) return;
    this.host.scrollTo({ left: this.host.scrollLeft + delta, behavior: instant ? "auto" : "smooth" });
  }

  private pick(i: number): void {
    this.mark(i);
    this.scrollToIndex(i, false);
    this.commit(i);
  }

  /** スクロールが止まったら、中央のカードを選択として確定する */
  private settle(): void {
    this.commit(this.nearest());
  }

  private commit(i: number): void {
    const v = this.items[i].value;
    if (v === this.current) return;
    this.current = v;
    this.onPick(v);
  }
}
