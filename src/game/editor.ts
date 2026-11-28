import {
  getMotor,
  isMeshing,
  pitchRadius,
  RANKS,
  type Design,
  type GearPlacement,
  type RankId,
} from "../sim";
import { BOARD, MAX_BOARD, MAX_LAYERS, TEETH_OPTIONS, type Board } from "./board";

export type GearSpec = Omit<GearPlacement, "id">;

export type PlaceResult =
  | { ok: true; meshWith: string[] }
  | { ok: false; reason: string };

const EPS = 1e-6;

/** 置こうとしている歯車が盤面に収まり、他と食い込まないかを調べる */
export function validatePlacement(
  design: Design,
  cand: GearSpec,
  ignoreId?: string,
  board: Board = BOARD,
): PlaceResult {
  if (!Number.isInteger(cand.x) || !Number.isInteger(cand.y)) {
    return { ok: false, reason: "格子点に置いてください" };
  }
  if (!TEETH_OPTIONS.includes(cand.teeth)) {
    return { ok: false, reason: "その歯数は使えません" };
  }
  if (!Number.isInteger(cand.layer) || cand.layer < 0 || cand.layer >= MAX_LAYERS) {
    return { ok: false, reason: "その層は使えません" };
  }
  const r = pitchRadius(cand.teeth);
  if (cand.x - r < -EPS || cand.y - r < -EPS || cand.x + r > board.cols + EPS || cand.y + r > board.rows + EPS) {
    return { ok: false, reason: "盤面の外にはみ出します" };
  }
  const meshWith: string[] = [];
  for (const g of design.gears) {
    if (g.id === ignoreId || g.layer !== cand.layer) continue;
    const d = Math.hypot(g.x - cand.x, g.y - cand.y);
    const sum = r + pitchRadius(g.teeth);
    if (d < sum - EPS) return { ok: false, reason: `歯車 ${g.id} と重なっています` };
    if (isMeshing({ ...cand, id: "_" }, g)) meshWith.push(g.id);
  }
  return { ok: true, meshWith };
}

/** g1, g2, ... のうち未使用で最小の id */
export function nextGearId(design: Design): string {
  const used = new Set(design.gears.map((g) => g.id));
  for (let n = 1; ; n++) if (!used.has(`g${n}`)) return `g${n}`;
}

const hasGear = (d: Design, id: string) => d.gears.some((g) => g.id === id);

/** 歯車を追加する。最初の歯車はモーターに自動で割り当てる (ドリルは専用ツールで設定する) */
export function addGear(design: Design, spec: GearSpec): { design: Design; id: string } {
  const id = nextGearId(design);
  const next: Design = { ...design, gears: [...design.gears, { id, ...spec }] };
  if (!hasGear(design, design.motorGearId)) next.motorGearId = id;
  return { design: next, id };
}

export function removeGear(design: Design, id: string): Design {
  return {
    ...design,
    gears: design.gears.filter((g) => g.id !== id),
    motorGearId: design.motorGearId === id ? "" : design.motorGearId,
    drillGearId: design.drillGearId === id ? "" : design.drillGearId,
  };
}

/** 歯車の位置・歯数・ランク・層を変える (id は保つ) */
export function updateGear(
  design: Design,
  id: string,
  patch: Partial<GearSpec>,
): Design {
  return {
    ...design,
    gears: design.gears.map((g) => (g.id === id ? { ...g, ...patch } : g)),
  };
}

export const setMotorGear = (d: Design, id: string): Design => ({ ...d, motorGearId: id });
export const setDrillGear = (d: Design, id: string): Design => ({ ...d, drillGearId: id });
export const setMotor = (d: Design, motorId: string): Design => ({ ...d, motorId });

export const emptyDesign = (motorId = "crank"): Design => ({
  gears: [],
  motorGearId: "",
  drillGearId: "",
  motorId,
});

/** 保存データなど外部から来た値を検証して Design にする。不正なら null */
export function parseDesign(raw: unknown, board: Board = MAX_BOARD): Design | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (!Array.isArray(o.gears)) return null;
  const rankIds = new Set<string>(RANKS.map((r) => r.id));
  const gears: GearPlacement[] = [];
  const ids = new Set<string>();
  for (const g of o.gears) {
    if (!g || typeof g !== "object") return null;
    const p = g as Record<string, unknown>;
    if (
      typeof p.id !== "string" || ids.has(p.id) ||
      typeof p.x !== "number" || typeof p.y !== "number" ||
      typeof p.layer !== "number" || typeof p.teeth !== "number" ||
      typeof p.rank !== "string" || !rankIds.has(p.rank)
    ) return null;
    ids.add(p.id);
    gears.push({ id: p.id, x: p.x, y: p.y, layer: p.layer, teeth: p.teeth, rank: p.rank as RankId });
  }
  const motorId = typeof o.motorId === "string" && getMotor(o.motorId) ? o.motorId : "crank";
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  const design: Design = { gears, motorId, motorGearId: str(o.motorGearId), drillGearId: str(o.drillGearId) };
  // 盤面に収まらない・食い込む歯車を含む保存データは受け付けない
  for (const g of gears) {
    const { id: _id, ...spec } = g;
    if (!validatePlacement(design, spec, g.id, board).ok) return null;
  }
  return design;
}

/** 元に戻す/やり直し付きの設計ストア */
export class DesignStore {
  private undoStack: Design[] = [];
  private redoStack: Design[] = [];
  private listeners: Array<(d: Design) => void> = [];

  constructor(private current: Design, private limit = 100) {}

  get design(): Design {
    return this.current;
  }
  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }
  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  subscribe(fn: (d: Design) => void): void {
    this.listeners.push(fn);
  }

  /** 新しい設計に変更する (履歴に積む) */
  commit(next: Design): void {
    if (next === this.current) return;
    this.undoStack.push(this.current);
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack = [];
    this.current = next;
    this.emit();
  }

  undo(): boolean {
    const prev = this.undoStack.pop();
    if (!prev) return false;
    this.redoStack.push(this.current);
    this.current = prev;
    this.emit();
    return true;
  }

  redo(): boolean {
    const next = this.redoStack.pop();
    if (!next) return false;
    this.undoStack.push(this.current);
    this.current = next;
    this.emit();
    return true;
  }

  private emit(): void {
    for (const fn of this.listeners) fn(this.current);
  }
}
