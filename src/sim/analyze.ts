import ranksJson from "../data/gearRanks.json";
import motorsJson from "../data/motors.json";
import type {
  Analysis,
  Design,
  DesignError,
  GearPlacement,
  GearRank,
  GearState,
  Motor,
  RankId,
} from "./types";

/** 歯車のモジュール (歯1枚あたりのピッチ円直径, セル単位)。全歯車で共通 */
export const MODULE = 0.5;
/** 座標・半径の比較に使う許容誤差 */
const EPS = 1e-6;
const RATIO_EPS = 1e-9;
const TWO_PI = Math.PI * 2;

export const RANKS = ranksJson as GearRank[];
export const MOTORS = motorsJson as Motor[];

const rankMap = new Map<RankId, GearRank>(RANKS.map((r) => [r.id, r]));

export function getRank(id: RankId): GearRank {
  const r = rankMap.get(id);
  if (!r) throw new Error(`unknown gear rank: ${id}`);
  return r;
}

export function getMotor(id: string): Motor | undefined {
  return MOTORS.find((m) => m.id === id);
}

/** ピッチ円半径 (セル単位) */
export function pitchRadius(teeth: number): number {
  return (teeth * MODULE) / 2;
}

/** 2枚が噛み合う (同一層でピッチ円が接する) か */
export function isMeshing(a: GearPlacement, b: GearPlacement): boolean {
  if (a.layer !== b.layer) return false;
  const d = Math.hypot(a.x - b.x, a.y - b.y);
  return Math.abs(d - (pitchRadius(a.teeth) + pitchRadius(b.teeth))) < EPS;
}

/** 2枚が同軸 (同じ x,y で層が違う) か */
export function isCoaxial(a: GearPlacement, b: GearPlacement): boolean {
  return a.layer !== b.layer && a.x === b.x && a.y === b.y;
}

/** 同一層で食い込んでいる (噛み合いでもない) か */
function isOverlapping(a: GearPlacement, b: GearPlacement): boolean {
  if (a.layer !== b.layer) return false;
  const d = Math.hypot(a.x - b.x, a.y - b.y);
  return d < pitchRadius(a.teeth) + pitchRadius(b.teeth) - EPS;
}

/** 0 以上 1 未満に正規化 */
function frac(v: number): number {
  return v - Math.floor(v);
}

interface Edge {
  to: number;
  kind: "mesh" | "axle";
}

/** 歯車列を解析する。純粋関数で、副作用はない。 */
export function analyzeDesign(design: Design): Analysis {
  const errors: DesignError[] = [];
  const gears = design.gears;
  const index = new Map<string, number>();
  gears.forEach((g, i) => index.set(g.id, i));

  const motor = getMotor(design.motorId);
  const motorIdx = index.get(design.motorGearId);
  const drillIdx = index.get(design.drillGearId);

  if (!motor || motorIdx === undefined) {
    errors.push({ type: "no-motor", message: "モーターを取り付ける歯車がありません", gearIds: [] });
  }
  if (drillIdx === undefined) {
    errors.push({ type: "no-drill", message: "ドリルが未設定です。「ドリル」ボタンで歯車に取り付けてください", gearIds: [] });
  }

  // 隣接リストと重なり判定
  const adj: Edge[][] = gears.map(() => []);
  for (let i = 0; i < gears.length; i++) {
    for (let j = i + 1; j < gears.length; j++) {
      const a = gears[i];
      const b = gears[j];
      if (isMeshing(a, b)) {
        adj[i].push({ to: j, kind: "mesh" });
        adj[j].push({ to: i, kind: "mesh" });
      } else if (isCoaxial(a, b)) {
        adj[i].push({ to: j, kind: "axle" });
        adj[j].push({ to: i, kind: "axle" });
      } else if (isOverlapping(a, b)) {
        errors.push({
          type: "overlap",
          message: `歯車 ${a.id} と ${b.id} が食い込んでいます`,
          gearIds: [a.id, b.id],
        });
      }
    }
  }

  const states = new Map<string, GearState>();
  for (const g of gears) {
    states.set(g.id, {
      id: g.id,
      ratio: 0,
      phase: 0,
      torque: 0,
      rpm: 0,
      overloaded: false,
      load: 0,
      powered: false,
    });
  }

  if (!motor || motorIdx === undefined) {
    return { ok: false, errors, gears: states };
  }

  const motorTorque = motor.ratedTorque;
  const motorRpm = motor.ratedRpm;
  const motorPower = (motorTorque * TWO_PI * motorRpm) / 60;

  // BFS で回転比・トルク・位相を伝える
  const ratio: number[] = new Array(gears.length).fill(0);
  const torque: number[] = new Array(gears.length).fill(0);
  const phase: number[] = new Array(gears.length).fill(0);
  const eff: number[] = new Array(gears.length).fill(0);
  const visited: boolean[] = new Array(gears.length).fill(false);

  visited[motorIdx] = true;
  ratio[motorIdx] = 1;
  torque[motorIdx] = motorTorque;
  eff[motorIdx] = 1;
  const queue: number[] = [motorIdx];
  const jamPairs = new Set<string>();

  for (let head = 0; head < queue.length; head++) {
    const ia = queue[head];
    const a = gears[ia];
    for (const e of adj[ia]) {
      const ib = e.to;
      const b = gears[ib];
      let nextRatio: number;
      if (e.kind === "mesh") nextRatio = (-ratio[ia] * a.teeth) / b.teeth;
      else nextRatio = ratio[ia];

      if (visited[ib]) {
        if (Math.abs(nextRatio - ratio[ib]) > RATIO_EPS) {
          const key = ia < ib ? `${ia}-${ib}` : `${ib}-${ia}`;
          if (!jamPairs.has(key)) {
            jamPairs.add(key);
            errors.push({
              type: "jam",
              message: `歯車 ${a.id} と ${b.id} の回転が矛盾して噛み込んでいます`,
              gearIds: [a.id, b.id],
            });
          }
        }
        continue;
      }

      visited[ib] = true;
      ratio[ib] = nextRatio;
      if (e.kind === "mesh") {
        const etaMesh = Math.min(getRank(a.rank).efficiency, getRank(b.rank).efficiency);
        torque[ib] = (torque[ia] * b.teeth * etaMesh) / a.teeth;
        eff[ib] = eff[ia] * etaMesh;
        // 歯が互い違いに噛み合う位相を求める
        const phi = Math.atan2(b.y - a.y, b.x - a.x);
        const fa = ((phi - phase[ia]) * a.teeth) / TWO_PI;
        const fb = frac(0.5 - fa);
        phase[ib] = phi + Math.PI - (fb * TWO_PI) / b.teeth;
      } else {
        torque[ib] = torque[ia];
        eff[ib] = eff[ia];
        phase[ib] = phase[ia];
      }
      queue.push(ib);
    }
  }

  for (let i = 0; i < gears.length; i++) {
    const g = gears[i];
    const st = states.get(g.id)!;
    if (!visited[i]) continue;
    st.powered = true;
    st.ratio = ratio[i];
    st.phase = phase[i];
    st.torque = torque[i];
    st.rpm = ratio[i] * motorRpm;
    st.load = torque[i] / getRank(g.rank).maxTorque;
    st.overloaded = st.load > 1;
  }

  const result: Analysis = {
    ok: false,
    errors,
    gears: states,
    motor: { rpm: motorRpm, torque: motorTorque, power: motorPower },
  };

  if (drillIdx !== undefined) {
    if (!visited[drillIdx]) {
      errors.push({
        type: "disconnected",
        message: "ドリルの歯車にモーターの動力が届いていません",
        gearIds: [gears[drillIdx].id],
      });
    } else if (jamPairs.size === 0) {
      const rpm = Math.abs(ratio[drillIdx]) * motorRpm;
      const t = torque[drillIdx];
      result.drill = {
        rpm,
        torque: t,
        reduction: Math.abs(1 / ratio[drillIdx]),
        efficiency: eff[drillIdx],
        powerIn: motorPower,
        powerOut: (t * TWO_PI * rpm) / 60,
      };
    }
  }

  result.ok = errors.length === 0;
  return result;
}
