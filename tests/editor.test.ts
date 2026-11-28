import { describe, expect, it } from "vitest";
import {
  DesignStore, addGear, emptyDesign, nextGearId, parseDesign, removeGear,
  setDrillGear, updateGear, validatePlacement,
} from "../src/game/editor";
import { PRESETS, TEMPLATES } from "../src/presets";
import { analyzeDesign } from "../src/sim";

describe("配置の検証", () => {
  const base = emptyDesign();
  it("盤面内の空きマスは置ける", () => {
    expect(validatePlacement(base, { x: 8, y: 8, layer: 0, teeth: 16, rank: "wood" }).ok).toBe(true);
  });
  it("盤面からはみ出すと置けない", () => {
    const r = validatePlacement(base, { x: 2, y: 8, layer: 0, teeth: 16, rank: "wood" }); // 半径4
    expect(r.ok).toBe(false);
    expect(validatePlacement(base, { x: 4, y: 8, layer: 0, teeth: 16, rank: "wood" }).ok).toBe(true);
    expect(validatePlacement(base, { x: 20, y: 8, layer: 0, teeth: 16, rank: "wood" }).ok).toBe(true);
    expect(validatePlacement(base, { x: 21, y: 8, layer: 0, teeth: 16, rank: "wood" }).ok).toBe(false);
  });
  it("同じ層で食い込むと置けず、接していれば噛み合いとして報告する", () => {
    const { design } = addGear(base, { x: 8, y: 8, layer: 0, teeth: 16, rank: "wood" });
    const bad = validatePlacement(design, { x: 12, y: 8, layer: 0, teeth: 16, rank: "wood" });
    expect(bad.ok).toBe(false);
    const ok = validatePlacement(design, { x: 16, y: 8, layer: 0, teeth: 16, rank: "wood" });
    expect(ok).toEqual({ ok: true, meshWith: ["g1"] });
  });
  it("別の層なら同じ位置 (同軸) に置ける", () => {
    const { design } = addGear(base, { x: 8, y: 8, layer: 0, teeth: 16, rank: "wood" });
    expect(validatePlacement(design, { x: 8, y: 8, layer: 1, teeth: 8, rank: "wood" }).ok).toBe(true);
  });
  it("不正な歯数・層・小数座標は置けない", () => {
    expect(validatePlacement(base, { x: 8, y: 8, layer: 0, teeth: 10, rank: "wood" }).ok).toBe(false);
    expect(validatePlacement(base, { x: 8, y: 8, layer: 9, teeth: 16, rank: "wood" }).ok).toBe(false);
    expect(validatePlacement(base, { x: 8.5, y: 8, layer: 0, teeth: 16, rank: "wood" }).ok).toBe(false);
  });
  it("自分自身は無視できる (移動の検証用)", () => {
    const { design, id } = addGear(base, { x: 8, y: 8, layer: 0, teeth: 16, rank: "wood" });
    expect(validatePlacement(design, { x: 9, y: 8, layer: 0, teeth: 16, rank: "wood" }, id).ok).toBe(true);
  });
  it("プリセットはすべて盤面に収まり、重なりもない", () => {
    for (const p of TEMPLATES) {
      for (const g of p.design.gears) {
        const { id, ...spec } = g;
        expect(validatePlacement(p.design, spec, id).ok, `${p.id}/${id}`).toBe(true);
      }
    }
  });
});

describe("編集操作", () => {
  it("最初の歯車だけモーターに自動割り当て。ドリルは自動では付かない", () => {
    let d = emptyDesign();
    d = addGear(d, { x: 6, y: 6, layer: 0, teeth: 8, rank: "wood" }).design;
    d = addGear(d, { x: 14, y: 6, layer: 0, teeth: 24, rank: "wood" }).design;
    d = addGear(d, { x: 6, y: 14, layer: 0, teeth: 8, rank: "wood" }).design;
    expect(d.motorGearId).toBe("g1");
    expect(d.drillGearId).toBe("");
  });
  it("削除でモーター/ドリルの割り当ても外れ、id は再利用される", () => {
    let d = emptyDesign();
    d = addGear(d, { x: 6, y: 6, layer: 0, teeth: 8, rank: "wood" }).design;
    d = removeGear(d, "g1");
    expect(d.gears).toHaveLength(0);
    expect(d.motorGearId).toBe("");
    expect(nextGearId(d)).toBe("g1");
  });
  it("updateGear は他の歯車を変えない", () => {
    let d = emptyDesign();
    d = addGear(d, { x: 6, y: 6, layer: 0, teeth: 8, rank: "wood" }).design;
    d = addGear(d, { x: 14, y: 6, layer: 0, teeth: 24, rank: "wood" }).design;
    const d2 = updateGear(d, "g2", { rank: "iron" });
    expect(d2.gears[0]).toBe(d.gears[0]);
    expect(d2.gears[1].rank).toBe("iron");
  });
  it("置いた設計がそのまま解析にかかる", () => {
    let d = emptyDesign();
    d = addGear(d, { x: 6, y: 6, layer: 0, teeth: 8, rank: "bronze" }).design;
    d = addGear(d, { x: 14, y: 6, layer: 0, teeth: 24, rank: "bronze" }).design;
    d = setDrillGear(d, "g2");
    const a = analyzeDesign(d);
    expect(a.ok).toBe(true);
    expect(a.drill!.reduction).toBeCloseTo(3);
  });
});

describe("履歴", () => {
  it("元に戻す/やり直し", () => {
    const s = new DesignStore(emptyDesign());
    const d1 = addGear(s.design, { x: 6, y: 6, layer: 0, teeth: 8, rank: "wood" }).design;
    s.commit(d1);
    const d2 = addGear(s.design, { x: 14, y: 6, layer: 0, teeth: 24, rank: "wood" }).design;
    s.commit(d2);
    expect(s.design.gears).toHaveLength(2);
    expect(s.undo()).toBe(true);
    expect(s.design.gears).toHaveLength(1);
    expect(s.canRedo).toBe(true);
    expect(s.redo()).toBe(true);
    expect(s.design.gears).toHaveLength(2);
    s.undo(); s.undo();
    expect(s.undo()).toBe(false);
  });
  it("新しい操作でやり直しは消える", () => {
    const s = new DesignStore(emptyDesign());
    s.commit(addGear(s.design, { x: 6, y: 6, layer: 0, teeth: 8, rank: "wood" }).design);
    s.undo();
    s.commit(addGear(s.design, { x: 10, y: 10, layer: 0, teeth: 8, rank: "wood" }).design);
    expect(s.canRedo).toBe(false);
  });
  it("変更がなければ履歴に積まない", () => {
    const s = new DesignStore(emptyDesign());
    s.commit(s.design);
    expect(s.canUndo).toBe(false);
  });
});

describe("保存データの検証", () => {
  it("プリセットは JSON 往復しても同じ", () => {
    const d = PRESETS[0].design;
    expect(parseDesign(JSON.parse(JSON.stringify(d)))).toEqual(d);
  });
  it("壊れたデータは null", () => {
    expect(parseDesign(null)).toBeNull();
    expect(parseDesign({ gears: "x" })).toBeNull();
    expect(parseDesign({ gears: [{ id: "a", x: 1, y: 1, layer: 0, teeth: 8, rank: "gold" }] })).toBeNull();
  });
  it("盤面外や食い込みを含むデータは null", () => {
    const g = (id: string, x: number) => ({ id, x, y: 10, layer: 0, teeth: 16, rank: "wood" });
    expect(parseDesign({ gears: [g("a", 1)] })).toBeNull();
    expect(parseDesign({ gears: [g("a", 8), g("b", 10)] })).toBeNull();
    expect(parseDesign({ gears: [g("a", 8), g("b", 16)] })).not.toBeNull();
  });
});
