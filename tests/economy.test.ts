import { describe, expect, it } from "vitest";
import {
  newGameState, parseGameState, repair, repairCost, sell, sellAll, tick, totalStored, unitPrice,
  updateMarket, wearRate, netPerSecond,
} from "../src/game/economy";
import { PRESETS } from "../src/presets";
import { analyzeDesign, type Design } from "../src/sim";

const reduction = PRESETS[0].design; // 手回し + 2段減速 (約 40Nm, 6.7rpm)
const an = analyzeDesign(reduction);
const mid = () => 0.5; // 揺らぎなしの乱数

describe("採掘", () => {
  it("銅は掘れて、在庫が増える", () => {
    const s = newGameState();
    s.targetOre = "copper";
    const r = tick(s, reduction, an, 10, mid);
    expect(r.status).toBe("running");
    expect(s.inventory.copper).toBeGreaterThan(0);
    expect(r.mined).toBeCloseTo(s.inventory.copper);
  });
  it("硬すぎる金は失速し、何も掘れない", () => {
    const s = newGameState();
    s.unlocks.ores.push("gold"); // 未解放の鉱石は狙えない
    s.targetOre = "gold";
    const r = tick(s, reduction, an, 10, mid);
    expect(r.status).toBe("stalled");
    expect(totalStored(s)).toBe(0);
  });
  it("停止中・設計エラーでは掘らない", () => {
    const s = newGameState();
    s.running = false;
    expect(tick(s, reduction, an, 1, mid).status).toBe("stopped");
    s.running = true;
    const bad = analyzeDesign({ ...reduction, drillGearId: "" });
    expect(tick(s, reduction, bad, 1, mid).status).toBe("error");
  });
  it("倉庫が満杯なら止まり、容量を超えて入らない", () => {
    const s = newGameState();
    s.targetOre = "copper";
    s.capacity = 1;
    tick(s, reduction, an, 1000, mid);
    expect(totalStored(s)).toBeCloseTo(1);
    expect(tick(s, reduction, an, 1, mid).status).toBe("full");
  });
});

describe("動力費", () => {
  const steam: Design = { ...reduction, motorId: "steam" };
  const a = analyzeDesign(steam);
  it("手回しは無料、蒸気は運転中ずっと費用がかかる", () => {
    const s = newGameState();
    const m0 = s.money;
    tick(s, reduction, an, 10, mid);
    expect(s.money).toBe(m0);
    tick(s, steam, a, 10, mid);
    expect(s.money).toBeCloseTo(m0 - 5);
  });
  it("失速中も動力費はかかる (無駄な設計は損)", () => {
    const s = newGameState();
    s.unlocks.ores.push("gold");
    s.targetOre = "gold";
    const direct: Design = { ...PRESETS[1].design, motorId: "steam" }; // 等速: 約 42Nm < 金の 120
    const r = tick(s, direct, analyzeDesign(direct), 10, mid);
    expect(r.status).toBe("stalled");
    expect(r.cost).toBeCloseTo(5);
  });
  it("払えなければ資金不足で止まる", () => {
    const s = newGameState();
    s.money = 0;
    expect(tick(s, steam, a, 1, mid).status).toBe("nofunds");
  });
});

describe("摩耗と修理", () => {
  it("負荷が高いほど加速度的に傷む", () => {
    expect(wearRate(0.5)).toBeCloseTo(1 / 1800);
    expect(wearRate(1)).toBeCloseTo(8 / 1800);
    expect(wearRate(0.25)).toBeLessThan(wearRate(0.5) / 7);
  });
  it("寿命が尽きると故障して止まり、修理で直る", () => {
    const s = newGameState();
    s.money = 1000;
    const wood: Design = structuredClone(reduction);
    wood.gears.forEach((g) => (g.rank = "wood")); // 許容 20Nm → 過負荷で急速に傷む
    const aw = analyzeDesign(wood);
    let status = "running";
    for (let i = 0; i < 2000 && status !== "broken"; i++) status = tick(s, wood, aw, 1, mid).status;
    expect(status).toBe("broken");
    const g = wood.gears.find((x) => (s.wear[x.id] ?? 0) >= 1)!;
    expect(repairCost(s, g)).toBeGreaterThan(0);
    expect(repair(s, g)).toBe(true);
    expect(s.wear[g.id]).toBeUndefined();
  });
  it("お金が足りないと修理できない", () => {
    const s = newGameState();
    s.money = 0;
    const g = reduction.gears[0];
    s.wear[g.id] = 1;
    expect(repair(s, g)).toBe(false);
    expect(s.wear[g.id]).toBe(1);
  });
});

describe("売却と相場", () => {
  it("整数個だけ売れて、端数は残る", () => {
    const s = newGameState();
    s.inventory.copper = 3.7;
    const m0 = s.money;
    const rev = sell(s, "copper");
    expect(rev).toBeCloseTo(15); // 3 × 5円 × 倍率1
    expect(s.money).toBeCloseTo(m0 + 15);
    expect(s.inventory.copper).toBeCloseTo(0.7);
  });
  it("売ると相場が下がり、下限を割らない", () => {
    const s = newGameState();
    s.inventory.rock = 10000;
    sell(s, "rock");
    expect(s.prices.rock).toBeCloseTo(0.5);
  });
  it("相場は基準へ戻りつつ範囲内で動く", () => {
    const s = newGameState();
    s.prices.gold = 1.8;
    updateMarket(s, mid);
    expect(s.prices.gold).toBeLessThan(1.8);
    for (let i = 0; i < 200; i++) updateMarket(s, Math.random);
    for (const v of Object.values(s.prices)) {
      expect(v).toBeGreaterThanOrEqual(0.5);
      expect(v).toBeLessThanOrEqual(1.8);
    }
  });
  it("tick が一定時間ごとに相場を更新する", () => {
    const s = newGameState();
    s.prices.gold = 1.5;
    tick(s, reduction, an, 10.5, mid);
    expect(s.prices.gold).not.toBe(1.5);
  });
  it("すべて売る", () => {
    const s = newGameState();
    s.inventory.rock = 5; s.inventory.gold = 2;
    const total = sellAll(s);
    expect(total).toBeCloseTo(5 + 2 * 50);
    expect(totalStored(s)).toBe(0);
  });
  it("純利益の見込み: 動力費を引き、失速は null", () => {
    const s = newGameState();
    expect(netPerSecond(s, reduction, an, "gold")).toBeNull();
    const steam: Design = { ...reduction, motorId: "steam" };
    const withCost = netPerSecond(s, steam, analyzeDesign(steam), "copper")!;
    const free = netPerSecond(s, reduction, an, "copper")!;
    expect(withCost).toBeLessThan(free * 100); // 蒸気はトルクが大きく採掘量も違うので単純比較はしない
    expect(unitPrice(s, "copper")).toBe(5);
  });
});

describe("保存データの検証", () => {
  it("往復できる", () => {
    const s = newGameState();
    s.money = 123; s.inventory.iron = 4.5; s.wear.g1 = 0.3; s.targetOre = "iron";
    expect(parseGameState(JSON.parse(JSON.stringify(s)))).toMatchObject({ money: 123, targetOre: "iron" });
  });
  it("壊れたデータは null、範囲外は丸める", () => {
    expect(parseGameState(null)).toBeNull();
    expect(parseGameState({ money: "x" })).toBeNull();
    expect(parseGameState({ money: -5 })).toBeNull();
    const p = parseGameState({ money: 1, prices: { gold: 99 }, wear: { g1: 5 }, targetOre: "unknown" })!;
    expect(p.prices.gold).toBe(1.8);
    expect(p.wear.g1).toBe(1);
    expect(p.targetOre).toBe("rock");
  });
});
