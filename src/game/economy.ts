import balance from "../data/balance.json";
import {
  ORES,
  evaluateMining,
  getMotor,
  getRank,
  type Analysis,
  type Design,
  type GearPlacement,
  type Ore,
} from "../sim";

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

export function newGameState(): GameState {
  return {
    money: balance.startMoney,
    inventory: Object.fromEntries(ORES.map((o) => [o.id, 0])),
    prices: Object.fromEntries(ORES.map((o) => [o.id, 1])),
    trend: Object.fromEntries(ORES.map((o) => [o.id, 0])),
    wear: {},
    targetOre: ORES[0].id,
    running: true,
    capacity: balance.capacity,
    marketTimer: balance.market.interval,
    totalEarned: 0,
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
  const m = evaluateMining(analysis.drill, oreById(oreId));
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

  const m = evaluateMining(analysis.drill, oreById(state.targetOre));
  if (!m.canCut) return { status: "stalled", mined: 0, cost };
  const room = state.capacity - totalStored(state);
  if (room <= 0) return { status: "full", mined: 0, cost };

  const mined = Math.min(room, m.ratePerSec * dt);
  state.inventory[state.targetOre] = (state.inventory[state.targetOre] ?? 0) + mined;
  return { status: "running", mined, cost };
}

// ---- 保存 -------------------------------------------------------------------

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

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
  return {
    ...base,
    money: o.money,
    inventory: rec(o.inventory, base.inventory, 0, 1e9),
    prices: rec(o.prices, base.prices, balance.market.min, balance.market.max),
    wear,
    targetOre: typeof o.targetOre === "string" && ORES.some((x) => x.id === o.targetOre) ? o.targetOre : base.targetOre,
    running: o.running !== false,
    totalEarned: finite(o.totalEarned) ? Math.max(0, o.totalEarned) : 0,
  };
}
