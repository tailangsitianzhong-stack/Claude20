import balance from "../data/balance.json";
import type { DrillOutput, Ore } from "./types";

/** ドリル1回転あたりに掘れる量 (将来、ドリルヘッドごとに変える) */
export const DEFAULT_CUT_PER_REV = balance.cutPerRev;

export interface MiningResult {
  /** トルクが硬さに届いて掘れるか */
  canCut: boolean;
  /** トルク ÷ 硬さ。1 未満は失速 */
  margin: number;
  /** 切削効率 0-1。余裕が小さいほど削れ残る */
  cutEfficiency: number;
  /** 毎秒の採掘量 */
  ratePerSec: number;
  /** 毎秒の売却額の目安 */
  incomePerSec: number;
}

/**
 * 切削効率 = 1 - 1/margin²。margin<=1 で 0 (失速)。
 * 動力一定 (rpm × torque = 一定) のとき、採掘量は margin = √3 付近で最大になる。
 * → 「小さい歯車で速く回す」と「大きい歯車で力を出す」の間に最適点ができる。
 */
export function evaluateMining(
  drill: DrillOutput,
  ore: Ore,
  cutPerRev = DEFAULT_CUT_PER_REV,
): MiningResult {
  const margin = drill.torque / ore.hardness;
  const canCut = margin > 1;
  const cutEfficiency = canCut ? 1 - 1 / (margin * margin) : 0;
  const ratePerSec = (drill.rpm / 60) * cutPerRev * cutEfficiency;
  return {
    canCut,
    margin,
    cutEfficiency,
    ratePerSec,
    incomePerSec: ratePerSec * ore.value,
  };
}

/** 動力一定のとき採掘量が最大になるトルク (設計のガイド表示用) */
export function recommendedTorque(ore: Ore): number {
  return Math.sqrt(3) * ore.hardness;
}
