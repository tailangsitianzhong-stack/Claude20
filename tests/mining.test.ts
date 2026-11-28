import { describe, expect, it } from "vitest";
import { analyzeDesign, evaluateMining, ORES, recommendedTorque, type DrillOutput } from "../src/sim";
import { PRESETS } from "../src/presets";

const ore = (id: string) => ORES.find((o) => o.id === id)!;

describe("採掘", () => {
  it("トルクが硬さ未満なら失速して掘れない", () => {
    const d = analyzeDesign(PRESETS[0].design).drill!; // 約 38Nm
    expect(evaluateMining(d, ore("rock")).canCut).toBe(true);
    expect(evaluateMining(d, ore("copper")).canCut).toBe(true);
    const gold = evaluateMining(d, ore("gold"));
    expect(gold.canCut).toBe(false);
    expect(gold.ratePerSec).toBe(0);
  });

  it("動力一定なら採掘量は margin = √3 付近で最大 (最適点がある)", () => {
    const power = 100; // rpm × torque を一定にして比較
    const rate = (margin: number) => {
      const torque = margin * ore("iron").hardness;
      const rpm = power / torque;
      const drill: DrillOutput = {
        rpm, torque, reduction: 1, efficiency: 1, powerIn: power, powerOut: power,
      };
      return evaluateMining(drill, ore("iron")).ratePerSec;
    };
    const best = rate(Math.sqrt(3));
    expect(best).toBeGreaterThan(rate(1.2));
    expect(best).toBeGreaterThan(rate(3));
    expect(recommendedTorque(ore("iron"))).toBeCloseTo(Math.sqrt(3) * 60);
  });
});
