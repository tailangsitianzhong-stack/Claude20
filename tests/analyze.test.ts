import { describe, expect, it } from "vitest";
import {
  analyzeDesign,
  isMeshing,
  pitchRadius,
  type Design,
  type GearPlacement,
} from "../src/sim";
import { PRESETS } from "../src/presets";

const preset = (id: string): Design => PRESETS.find((p) => p.id === id)!.design;

describe("噛み合い判定", () => {
  const g = (id: string, x: number, y: number, teeth: number, layer = 0): GearPlacement => ({
    id, x, y, layer, teeth, rank: "wood",
  });

  it("ピッチ円が接していれば噛み合う", () => {
    expect(pitchRadius(8)).toBe(2);
    expect(isMeshing(g("a", 0, 0, 8), g("b", 8, 0, 24))).toBe(true); // 半径 2 + 6 = 距離 8
    expect(isMeshing(g("a", 0, 0, 8), g("b", 7, 0, 24))).toBe(false); // 食い込み
    expect(isMeshing(g("a", 0, 0, 8), g("b", 9, 0, 24))).toBe(false); // 離れている
  });

  it("斜め (3-4-5) でも噛み合う", () => {
    expect(isMeshing(g("a", 0, 0, 24), g("b", 3, 4, 16))).toBe(false); // 6+4=10 != 5
    expect(isMeshing(g("a", 0, 0, 16), g("b", 6, 8, 24))).toBe(true); // 4+6=10
  });

  it("層が違えば噛み合わない", () => {
    expect(isMeshing(g("a", 0, 0, 8), g("b", 8, 0, 24, 1))).toBe(false);
  });
});

describe("歯車列の解析", () => {
  it("2段減速: 回転は 1/9、トルクは 9 倍 × 効率²", () => {
    const a = analyzeDesign(preset("reduction"));
    expect(a.ok).toBe(true);
    const d = a.drill!;
    expect(d.reduction).toBeCloseTo(9, 9);
    expect(d.rpm).toBeCloseTo(60 / 9, 9);
    // 手回し 5Nm × 9 × 0.94²
    expect(d.torque).toBeCloseTo(5 * 9 * 0.94 * 0.94, 9);
    expect(d.efficiency).toBeCloseTo(0.94 * 0.94, 9);
  });

  it("動力は増えない (出力 <= 入力) 。損失は効率の積", () => {
    const a = analyzeDesign(preset("reduction"));
    const d = a.drill!;
    expect(d.powerOut).toBeLessThanOrEqual(d.powerIn);
    expect(d.powerOut / d.powerIn).toBeCloseTo(d.efficiency, 9);
  });

  it("噛み合うと逆回転、同軸は同回転", () => {
    const a = analyzeDesign(preset("reduction"));
    expect(a.gears.get("g1")!.ratio).toBeCloseTo(1);
    expect(a.gears.get("g2")!.ratio).toBeCloseTo(-1 / 3);
    expect(a.gears.get("g3")!.ratio).toBeCloseTo(-1 / 3); // g2 と同軸
    expect(a.gears.get("g4")!.ratio).toBeCloseTo(1 / 9);
  });

  it("等速: 同歯数なら回転もトルクも変わらず効率だけ落ちる", () => {
    const a = analyzeDesign(preset("direct"));
    expect(a.ok).toBe(true);
    expect(a.drill!.reduction).toBeCloseTo(1);
    expect(a.drill!.torque).toBeCloseTo(20 * 0.92 * 0.92);
  });

  it("3枚が輪になり方向が矛盾すると噛み込む", () => {
    const a = analyzeDesign(preset("jam"));
    expect(a.ok).toBe(false);
    expect(a.errors.some((e) => e.type === "jam")).toBe(true);
    expect(a.drill).toBeUndefined();
  });

  it("偶数の輪 (4枚の正方形配置) は噛み込まない", () => {
    const d: Design = {
      motorId: "crank",
      motorGearId: "a",
      drillGearId: "c",
      gears: [
        { id: "a", x: 0, y: 0, layer: 0, teeth: 8, rank: "wood" },
        { id: "b", x: 4, y: 0, layer: 0, teeth: 8, rank: "wood" },
        { id: "c", x: 4, y: 4, layer: 0, teeth: 8, rank: "wood" },
        { id: "d", x: 0, y: 4, layer: 0, teeth: 8, rank: "wood" },
      ],
    };
    const a = analyzeDesign(d);
    expect(a.errors.filter((e) => e.type === "jam")).toHaveLength(0);
    expect(a.ok).toBe(true);
  });

  it("食い込んだ歯車はエラー", () => {
    const d = structuredClone(preset("direct"));
    d.gears[1].x = 7;
    const a = analyzeDesign(d);
    expect(a.errors.some((e) => e.type === "overlap")).toBe(true);
  });

  it("許容トルク超過を検出する", () => {
    const d = structuredClone(preset("reduction"));
    d.motorId = "electric"; // 80Nm → 末端で 600Nm 超
    for (const g of d.gears) g.rank = "wood";
    const a = analyzeDesign(d);
    expect(a.gears.get("g4")!.overloaded).toBe(true);
    expect(a.gears.get("g1")!.overloaded).toBe(true); // 80Nm > 20Nm
  });

  it("動力が届かないドリルは disconnected", () => {
    const d = structuredClone(preset("direct"));
    d.gears[2].x = 30;
    const a = analyzeDesign(d);
    expect(a.errors.some((e) => e.type === "disconnected")).toBe(true);
    expect(a.ok).toBe(false);
  });

  it("モーター・ドリル未設定はエラー", () => {
    const d = structuredClone(preset("direct"));
    d.motorGearId = "none";
    expect(analyzeDesign(d).errors.some((e) => e.type === "no-motor")).toBe(true);
    const d2 = structuredClone(preset("direct"));
    d2.drillGearId = "none";
    expect(analyzeDesign(d2).errors.some((e) => e.type === "no-drill")).toBe(true);
  });
});

describe("歯の位相 (見た目の噛み合い)", () => {
  /** 接触線上で A の歯が B の隙間に入っているか (a+b ≡ 0.5 mod 1) を時刻ごとに確認 */
  it("どの時刻でも歯が互い違いになる", () => {
    const d: Design = {
      motorId: "crank",
      motorGearId: "a",
      drillGearId: "c",
      gears: [
        { id: "a", x: 0, y: 0, layer: 0, teeth: 16, rank: "wood" },
        { id: "b", x: 6, y: 8, layer: 0, teeth: 24, rank: "wood" }, // 斜め
        { id: "c", x: 6, y: 8, layer: 1, teeth: 8, rank: "wood" },
      ],
    };
    const an = analyzeDesign(d);
    const A = an.gears.get("a")!;
    const B = an.gears.get("b")!;
    const phi = Math.atan2(8, 6);
    for (const m of [0, 0.37, 1.9, 5.1, 12.3]) {
      const ta = A.phase + A.ratio * m;
      const tb = B.phase + B.ratio * m;
      const a = ((phi - ta) * 16) / (2 * Math.PI);
      const b = ((phi + Math.PI - tb) * 24) / (2 * Math.PI);
      const s = (((a + b) % 1) + 1) % 1;
      expect(s).toBeCloseTo(0.5, 9);
    }
  });
});
