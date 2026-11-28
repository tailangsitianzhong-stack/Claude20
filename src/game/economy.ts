import balance from "../data/balance.json";
import {
  MOTORS,
  ORES,
  RANKS,
  evaluateMining,
  getMotor,
  getRank,
  type Analysis,
  type Design,
  type GearPlacement,
  type Ore,
} from "../sim";

/** 購入で広がる要素。レベルは 0 が初期状態 */
export interface Unlocks {
  ranks: string[];
  motors: string[];
  ores: string[];
  boardLevel: number;
  storageLevel: number;
  drillLevel: number;
}

export interface GameState {
  money: number;
  /** 鉱石 id → 在庫 (小数は掘削途中の端数) */
  inventory: Record<string, number>;
  /** 鉱石 id → 相場倍率 */
  prices: Record<string, number>;
  /** 鉱石 id → 直近の相場の増減 (表示用) */
  trend: Record<string, number>;
  /** 歯車 id → 摩耗 0..1。1 で故障 */
  wear: Record<string, number>;
  targetOre: string;
  running: boolean;
  capacity: number;
  marketTimer: number;
  totalEarned: number;
  unlocks: Unlocks;
  /** 最後に保存した時刻 (ms)。放置収益の計算に使う */
  savedAt: number;
}

export type MineStatus =
  | "running"
  | "stopped"
  | "stalled"
  | "full"
  | "broken"
  | "nofunds"
  | "error";

export const STATUS_LABEL: Record<MineStatus, string> = {
  running: "稼働中",
  stopped: "停止中",
  stalled: "失速",
  full: "倉庫満杯",
  broken: "故障",
  nofunds: "資金不足",
  error: "設計エラー",
};

export interface TickResult {
  status: MineStatus;
  mined: number;
  cost: number;
}

export function newUnlocks(): Unlocks {
  return { ranks: ["wood"], motors: ["crank"], ores: ["rock", "copper"], boardLevel: 0, storageLevel: 0, drillLevel: 0 };
}

export const capacityOf = (u: Unlocks): number => balance.storageLevels[u.storageLevel].capacity;
export const boardOf = (u: Unlocks) => balance.boardLevels[u.boardLevel];
/** ドリル1回転あたりの掘削量 (ドリルヘッドの強化を含む) */
export const cutPerRevOf = (u: Unlocks): number => balance.cutPerRev * balance.drillLevels[u.drillLevel].mult;
export const hasRank = (s: GameState, id: string): boolean => s.unlocks.ranks.includes(id);
export const hasMotor = (s: GameState, id: string): boolean => s.unlocks.motors.includes(id);
export const hasOre = (s: GameState, id: string): boolean => s.unlocks.ores.includes(id);

export function newGameState(): GameState {
  const unlocks = newUnlocks();
  return {
    money: balance.startMoney,
    inventory: Object.fromEntries(ORES.map((o) => [o.id, 0])),
    prices: Object.fromEntries(ORES.map((o) => [o.id, 1])),
    trend: Object.fromEntries(ORES.map((o) => [o.id, 0])),
    wear: {},
    targetOre: ORES[0].id,
    running: true,
    capacity: capacityOf(unlocks),
    marketTimer: balance.market.interval,
    totalEarned: 0,
    unlocks,
    savedAt: Date.now(),
  };
}

export const oreById = (id: string): Ore => ORES.find((o) => o.id === id) ?? ORES[0];
export const totalStored = (s: GameState): number => Object.values(s.inventory).reduce((a, b) => a + b, 0);
export const unitPrice = (s: GameState, oreId: string): number => oreById(oreId).value * s.prices[oreId];
export const isBroken = (s: GameState, gearId: string): boolean => (s.wear[gearId] ?? 0) >= 1;

/** 荷重率から摩耗の進み (毎秒)。許容トルクの半分で寿命 lifeSecondsAtHalfLoad、負荷の 3 乗で速くなる */
export function wearRate(load: number): number {
  const { lifeSecondsAtHalfLoad: life, exponent } = balance.wear;
  return Math.pow(Math.max(0, load) / 0.5, exponent) / life;
}

export function repairCost(state: GameState, gear: GearPlacement): number {
  const w = state.wear[gear.id] ?? 0;
  if (w <= 0) return 0;
  const full = balance.repair.base + getRank(gear.rank).price * balance.repair.rankFactor;
  return Math.ceil(full * w);
}

export function repairAllCost(state: GameState, design: Design): number {
  return design.gears.reduce((sum, g) => sum + repairCost(state, g), 0);
}

/** 修理。資金が足りなければ false */
export function repair(state: GameState, gear: GearPlacement): boolean {
  const c = repairCost(state, gear);
  if (c === 0) return true;
  if (state.money < c) return false;
  state.money -= c;
  delete state.wear[gear.id];
  return true;
}

/** 払える範囲で、壊れている/傷んでいる歯車を安い順に修理する */
export function repairAll(state: GameState, design: Design): number {
  let n = 0;
  const gears = [...design.gears].sort((a, b) => repairCost(state, a) - repairCost(state, b));
  for (const g of gears) if ((state.wear[g.id] ?? 0) > 0 && repair(state, g)) n++;
  return n;
}

/** 相場を1回更新する。基準値 1 へ戻りつつ揺れる */
export function updateMarket(state: GameState, rng: () => number = Math.random): void {
  const m = balance.market;
  for (const ore of ORES) {
    const old = state.prices[ore.id];
    const next = old + (1 - old) * m.revert + (rng() - 0.5) * m.noise;
    state.prices[ore.id] = Math.min(m.max, Math.max(m.min, next));
    state.trend[ore.id] = state.prices[ore.id] - old;
  }
}

/** 鉱石を売る。整数個だけ売り、売った分だけ相場が下がる。売上を返す */
export function sell(state: GameState, oreId: string, amount = Infinity): number {
  const have = Math.floor(state.inventory[oreId] ?? 0);
  const n = Math.min(have, Math.floor(amount));
  if (n <= 0) return 0;
  const revenue = n * unitPrice(state, oreId);
  state.inventory[oreId] -= n;
  state.money += revenue;
  state.totalEarned += revenue;
  state.prices[oreId] = Math.max(balance.market.min, state.prices[oreId] - balance.market.sellImpact * n);
  return revenue;
}

export function sellAll(state: GameState): number {
  return ORES.reduce((sum, o) => sum + sell(state, o.id), 0);
}

export function sellAllValue(state: GameState): number {
  return ORES.reduce((sum, o) => sum + Math.floor(state.inventory[o.id] ?? 0) * unitPrice(state, o.id), 0);
}

/** 現在の相場での毎秒の純利益の見込み (売上 - 動力費)。失速なら null */
export function netPerSecond(state: GameState, design: Design, analysis: Analysis, oreId: string): number | null {
  if (!analysis.drill) return null;
  const m = evaluateMining(analysis.drill, oreById(oreId), cutPerRevOf(state.unlocks));
  if (!m.canCut) return null;
  return m.ratePerSec * unitPrice(state, oreId) - (getMotor(design.motorId)?.upkeep ?? 0);
}

/**
 * ゲームを dt 秒進める。state を直接書き換え、稼働状況を返す。
 * 順序: 相場更新 → 停止/エラー判定 → 故障判定 → 動力費 → 摩耗 → 採掘
 */
export function tick(
  state: GameState,
  design: Design,
  analysis: Analysis,
  dt: number,
  rng: () => number = Math.random,
): TickResult {
  state.marketTimer -= dt;
  while (state.marketTimer <= 0) {
    updateMarket(state, rng);
    state.marketTimer += balance.market.interval;
  }

  // 未解放の鉱石を狙っていたら、解放済みの先頭に戻す
  if (!hasOre(state, state.targetOre)) state.targetOre = state.unlocks.ores[0] ?? ORES[0].id;

  const idle = (status: MineStatus): TickResult => ({ status, mined: 0, cost: 0 });
  if (!state.running) return idle("stopped");
  if (!analysis.ok || !analysis.drill) return idle("error");
  if (design.gears.some((g) => analysis.gears.get(g.id)?.powered && isBroken(state, g.id))) return idle("broken");

  const upkeep = getMotor(design.motorId)?.upkeep ?? 0;
  const cost = upkeep * dt;
  if (state.money < cost) return idle("nofunds");
  state.money -= cost;

  for (const g of design.gears) {
    const st = analysis.gears.get(g.id);
    if (!st?.powered) continue;
    state.wear[g.id] = Math.min(1, (state.wear[g.id] ?? 0) + wearRate(st.load) * dt);
  }

  const m = evaluateMining(analysis.drill, oreById(state.targetOre), cutPerRevOf(state.unlocks));
  if (!m.canCut) return { status: "stalled", mined: 0, cost };
  const room = state.capacity - totalStored(state);
  if (room <= 0) return { status: "full", mined: 0, cost };

  const mined = Math.min(room, m.ratePerSec * dt);
  state.inventory[state.targetOre] = (state.inventory[state.targetOre] ?? 0) + mined;
  return { status: "running", mined, cost };
}

// ---- 保存 -------------------------------------------------------------------

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

const level = (v: unknown, max: number): number =>
  finite(v) ? Math.min(max, Math.max(0, Math.floor(v))) : 0;

function parseUnlocks(raw: unknown): Unlocks {
  const base = newUnlocks();
  if (!raw || typeof raw !== "object") return base;
  const o = raw as Record<string, unknown>;
  const list = (v: unknown, fallback: string[], valid: string[]) => {
    const out = new Set(fallback);
    if (Array.isArray(v)) for (const x of v) if (typeof x === "string" && valid.includes(x)) out.add(x);
    return [...out];
  };
  return {
    ranks: list(o.ranks, base.ranks, RANKS.map((r) => r.id)),
    motors: list(o.motors, base.motors, MOTORS.map((m) => m.id)),
    ores: list(o.ores, base.ores, ORES.map((x) => x.id)),
    boardLevel: level(o.boardLevel, balance.boardLevels.length - 1),
    storageLevel: level(o.storageLevel, balance.storageLevels.length - 1),
    drillLevel: level(o.drillLevel, balance.drillLevels.length - 1),
  };
}

/** 保存データを検証して GameState にする。壊れていれば null */
export function parseGameState(raw: unknown): GameState | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const base = newGameState();
  if (!finite(o.money) || o.money < 0) return null;
  const rec = (v: unknown, fallback: Record<string, number>, min: number, max: number) => {
    const out = { ...fallback };
    if (v && typeof v === "object") {
      for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
        if (finite(val)) out[k] = Math.min(max, Math.max(min, val));
      }
    }
    return out;
  };
  const wear: Record<string, number> = {};
  if (o.wear && typeof o.wear === "object") {
    for (const [k, val] of Object.entries(o.wear as Record<string, unknown>)) {
      if (finite(val) && val > 0) wear[k] = Math.min(1, val);
    }
  }
  const unlocks = parseUnlocks(o.unlocks);
  return {
    ...base,
    unlocks,
    capacity: capacityOf(unlocks),
    savedAt: finite(o.savedAt) ? o.savedAt : Date.now(),
    money: o.money,
    inventory: rec(o.inventory, base.inventory, 0, 1e9),
    prices: rec(o.prices, base.prices, balance.market.min, balance.market.max),
    wear,
    targetOre: typeof o.targetOre === "string" && ORES.some((x) => x.id === o.targetOre) ? o.targetOre : base.targetOre,
    running: o.running !== false,
    totalEarned: finite(o.totalEarned) ? Math.max(0, o.totalEarned) : 0,
  };
}

// ---- 放置収益 ---------------------------------------------------------------

export interface OfflineReport {
  /** 離れていた時間 (秒。上限あり) */
  away: number;
  /** そのうち実際に稼働した時間 (効率係数を掛ける前) */
  worked: number;
  oreId: string;
  mined: number;
  cost: number;
  /** 止まった理由。null なら最後まで稼働 */
  stoppedBy: "full" | "broken" | "nofunds" | "stalled" | "error" | "stopped" | null;
}

/**
 * アプリを閉じていた間の採掘を、現在の設計で一括計算する。
 * 効率係数 (offline.efficiency) を掛け、上限時間を超えた分は無視する。
 * 倉庫満杯・故障・資金不足のうち最初に起きたところで止まる。
 */
export function simulateOffline(
  state: GameState,
  design: Design,
  analysis: Analysis,
  awaySeconds: number,
): OfflineReport {
  const { efficiency, maxHours } = balance.offline;
  const away = Math.min(Math.max(0, awaySeconds), maxHours * 3600);
  const report: OfflineReport = { away, worked: 0, oreId: state.targetOre, mined: 0, cost: 0, stoppedBy: null };

  if (!state.running) return { ...report, stoppedBy: "stopped" };
  if (!analysis.ok || !analysis.drill) return { ...report, stoppedBy: "error" };
  if (design.gears.some((g) => analysis.gears.get(g.id)?.powered && isBroken(state, g.id))) return { ...report, stoppedBy: "broken" };

  const m = evaluateMining(analysis.drill, oreById(state.targetOre), cutPerRevOf(state.unlocks));
  const upkeep = getMotor(design.motorId)?.upkeep ?? 0;

  // 各要因で止まるまでの時間 (稼働時間ベース)
  let t = away * efficiency;
  let reason: OfflineReport["stoppedBy"] = null;
  const limit = (time: number, why: NonNullable<OfflineReport["stoppedBy"]>) => {
    if (time < t) { t = Math.max(0, time); reason = why; }
  };

  for (const g of design.gears) {
    const st = analysis.gears.get(g.id);
    if (!st?.powered) continue;
    const r = wearRate(st.load);
    if (r > 0) limit((1 - (state.wear[g.id] ?? 0)) / r, "broken");
  }
  if (upkeep > 0) limit(state.money / upkeep, "nofunds");
  const rate = m.canCut ? m.ratePerSec : 0;
  if (rate > 0) limit(Math.max(0, state.capacity - totalStored(state)) / rate, "full");

  // 動力費と摩耗は失速中も発生する
  report.worked = t;
  report.cost = upkeep * t;
  state.money = Math.max(0, state.money - report.cost);
  for (const g of design.gears) {
    const st = analysis.gears.get(g.id);
    if (!st?.powered) continue;
    state.wear[g.id] = Math.min(1, (state.wear[g.id] ?? 0) + wearRate(st.load) * t);
  }
  if (!m.canCut) return { ...report, stoppedBy: "stalled" };

  report.mined = rate * t;
  state.inventory[state.targetOre] = (state.inventory[state.targetOre] ?? 0) + report.mined;
  report.stoppedBy = reason;
  return report;
}
