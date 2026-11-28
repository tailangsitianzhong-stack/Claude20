export type RankId = "wood" | "stone" | "bronze" | "iron" | "steel" | "titanium";

export interface GearRank {
  id: RankId;
  name: string;
  /** 1回の噛み合いごとの伝達効率 (0-1) */
  efficiency: number;
  /** 許容トルク。超えると過負荷 */
  maxTorque: number;
  color: string;
  price: number;
}

export interface Ore {
  id: string;
  name: string;
  /** 掘り始めるのに必要なトルク */
  hardness: number;
  value: number;
  color: string;
}

export interface Motor {
  id: string;
  name: string;
  ratedTorque: number;
  ratedRpm: number;
  price: number;
  /** 運転中に毎秒かかる燃料・保守費 */
  upkeep: number;
}

/** グリッド上の歯車1枚。座標の単位は「セル」。 */
export interface GearPlacement {
  id: string;
  x: number;
  y: number;
  /** 層 (奥行き方向)。同じ x,y で層が違う歯車は同軸で連結する */
  layer: number;
  teeth: number;
  rank: RankId;
}

export interface Design {
  gears: GearPlacement[];
  /** モーターが取り付く歯車 (その軸) */
  motorGearId: string;
  motorId: string;
  /** ドリルが取り付く歯車 (その軸) */
  drillGearId: string;
}

export type DesignErrorType =
  | "no-motor"
  | "no-drill"
  | "overlap"
  | "jam"
  | "disconnected";

export interface DesignError {
  type: DesignErrorType;
  message: string;
  gearIds: string[];
}

export interface GearState {
  id: string;
  /** モーター軸に対する符号付き回転比 (ω_gear / ω_motor)。負は逆回転 */
  ratio: number;
  /** 描画用の初期位相(rad)。angle(t) = phase + ratio * motorAngle(t) */
  phase: number;
  /** この軸が伝えているトルク */
  torque: number;
  /** 符号付き rpm */
  rpm: number;
  /** 許容トルクを超えているか */
  overloaded: boolean;
  /** 許容トルクに対する負荷率 (1 超で過負荷) */
  load: number;
  /** モーターから動力が届いているか */
  powered: boolean;
}

export interface DrillOutput {
  rpm: number;
  torque: number;
  /** 総合減速比 (モーター回転数 ÷ ドリル回転数) */
  reduction: number;
  /** モーター→ドリルの総合伝達効率 */
  efficiency: number;
  powerIn: number;
  powerOut: number;
}

export interface Analysis {
  ok: boolean;
  errors: DesignError[];
  gears: Map<string, GearState>;
  motor?: { rpm: number; torque: number; power: number };
  drill?: DrillOutput;
}
