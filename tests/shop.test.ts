import { describe, expect, it } from "vitest";
import { buy, canBuy, catalog, fitDesignToOwned, grantUsed, itemById, nextLevel } from "../src/game/shop";
import {
  cutPerRevOf, hasRank, newGameState, parseGameState, simulateOffline, tick, totalStored,
} from "../src/game/economy";
import { PRESETS, STARTER_PRESET } from "../src/presets";
import { analyzeDesign } from "../src/sim";

describe("購入", () => {
  it("初期状態で持っているもの", () => {
    const s = newGameState();
    expect(s.unlocks.ranks).toEqual(["wood"]);
    expect(s.unlocks.motors).toEqual(["crank"]);
    expect(s.unlocks.ores).toEqual(["rock", "copper"]);
    expect(s.capacity).toBe(100);
  });
  it("お金が足りなければ買えず、足りれば引かれて解放される", () => {
    const s = newGameState();
    s.money = 100;
    expect(buy(s, "rank:stone")).toEqual({ ok: false, reason: "お金が足りません" }); // ¥150
    s.money = 200;
    expect(buy(s, "rank:stone").ok).toBe(true);
    expect(s.money).toBe(50);
    expect(hasRank(s, "stone")).toBe(true);
    expect(buy(s, "rank:stone")).toEqual({ ok: false, reason: "購入済みです" });
  });
  it("段階式は順番に買う", () => {
    const s = newGameState();
    s.money = 1e6;
    expect(canBuy(s, itemById("board:2")!).ok).toBe(false);
    expect(buy(s, "board:1").ok).toBe(true);
    expect(buy(s, "board:2").ok).toBe(true);
    expect(s.unlocks.boardLevel).toBe(2);
    expect(nextLevel(s, "board")!.id).toBe("board:3");
  });
  it("倉庫の拡張で容量が増える", () => {
    const s = newGameState();
    s.money = 1e6;
    buy(s, "storage:1");
    expect(s.capacity).toBe(200);
  });
  it("ドリル強化で採掘量が上がる", () => {
    const s = newGameState();
    s.money = 1e6;
    const d = STARTER_PRESET.design;
    const an = analyzeDesign(d);
    const a = newGameState(); a.money = 0;
    tick(s, d, an, 10, () => 0.5);
    const before = s.inventory.rock;
    s.inventory.rock = 0;
    buy(s, "drill:1");
    expect(cutPerRevOf(s.unlocks) / cutPerRevOf(a.unlocks)).toBeCloseTo(1.6);
    tick(s, d, an, 10, () => 0.5);
    expect(s.inventory.rock / before).toBeCloseTo(1.6, 5);
  });
  it("未解放の鉱石は狙えず、買うと掘れる", () => {
    const s = newGameState();
    s.targetOre = "iron";
    const d = PRESETS[0].design; // 約 40Nm。鉄(60)は掘れないが、未解放なら先に戻される
    tick(s, d, analyzeDesign(d), 1, () => 0.5);
    expect(s.targetOre).toBe("rock");
    s.money = 1000;
    buy(s, "ore:iron");
    s.targetOre = "iron";
    tick(s, d, analyzeDesign(d), 1, () => 0.5);
    expect(s.targetOre).toBe("iron");
  });
  it("全商品に id・価格があり、重複しない", () => {
    const ids = catalog().map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const i of catalog()) expect(i.price).toBeGreaterThanOrEqual(0);
  });
});

describe("テンプレートと救済", () => {
  it("未所持の素材・動力源は、持っている中で最良のものに置き換わる", () => {
    const s = newGameState();
    const r = fitDesignToOwned(PRESETS[0].design, s); // 青銅 → 木
    expect(r.design.gears.every((g) => g.rank === "wood")).toBe(true);
    expect(r.replaced.length).toBeGreaterThan(0);
    s.money = 1e6;
    buy(s, "rank:stone");
    expect(fitDesignToOwned(PRESETS[0].design, s).design.gears[0].rank).toBe("stone");
    expect(fitDesignToOwned(PRESETS[1].design, s).design.motorId).toBe("crank"); // 水車 → 手回し
  });
  it("持っているものは変えない", () => {
    const r = fitDesignToOwned(STARTER_PRESET.design, newGameState());
    expect(r.replaced).toEqual([]);
    expect(r.design).toEqual(STARTER_PRESET.design);
  });
  it("古い保存データの設計で使われている素材は持っていることにする", () => {
    const s = newGameState();
    expect(grantUsed(s, PRESETS[0].design)).toBe(true);
    expect(hasRank(s, "bronze")).toBe(true);
    expect(grantUsed(s, PRESETS[0].design)).toBe(false);
  });
  it("入門テンプレートは最初の状態で岩を掘れて、木の許容トルクに収まる", () => {
    const s = newGameState();
    const an = analyzeDesign(STARTER_PRESET.design);
    expect(an.ok).toBe(true);
    for (const g of STARTER_PRESET.design.gears) expect(an.gears.get(g.id)!.overloaded).toBe(false);
    const r = tick(s, STARTER_PRESET.design, an, 10, () => 0.5);
    expect(r.status).toBe("running");
    expect(totalStored(s)).toBeGreaterThan(0);
  });
});

describe("放置収益", () => {
  const d = STARTER_PRESET.design;
  const an = analyzeDesign(d);
  const online = (sec: number) => {
    const s = newGameState();
    for (let i = 0; i < sec; i++) tick(s, d, an, 1, () => 0.5);
    return s;
  };
  it("効率係数を掛けた分だけ掘れる", () => {
    const on = online(60); // 倉庫 (100) に届かない長さで比べる
    const off = newGameState();
    const rep = simulateOffline(off, d, an, 60);
    expect(rep.mined / totalStored(on)).toBeCloseTo(0.6, 1);
    expect(off.inventory.rock).toBeCloseTo(rep.mined);
  });
  it("上限時間を超えて離れても、上限まで", () => {
    const rep = simulateOffline(newGameState(), d, an, 100 * 3600);
    expect(rep.away).toBe(8 * 3600);
  });
  it("倉庫が満杯になったら、そこで止まる", () => {
    const s = newGameState();
    const rep = simulateOffline(s, d, an, 8 * 3600);
    expect(rep.stoppedBy).toBe("full");
    expect(totalStored(s)).toBeCloseTo(s.capacity);
  });
  it("歯車が寿命を迎えたら、そこで止まり、故障として記録される", () => {
    const s = newGameState();
    s.capacity = 1e9;
    const rep = simulateOffline(s, d, an, 8 * 3600);
    expect(rep.stoppedBy).toBe("broken");
    expect(Object.values(s.wear).some((w) => w >= 1)).toBe(true);
  });
  it("停止中・設計エラー・失速では掘らない", () => {
    const s = newGameState();
    s.running = false;
    expect(simulateOffline(s, d, an, 3600).stoppedBy).toBe("stopped");
    s.running = true;
    s.targetOre = "copper"; // 入門は約 16Nm。銅(30)は失速
    const rep = simulateOffline(s, d, an, 3600);
    expect(rep.stoppedBy).toBe("stalled");
    expect(rep.mined).toBe(0);
  });
  it("動力費が払えなくなったら止まる", () => {
    const s = newGameState();
    s.money = 1;
    const steam = structuredClone(d);
    steam.motorId = "steam";
    steam.gears.forEach((g) => (g.rank = "titanium")); // 高トルクで壊れて先に止まらないように
    const rep = simulateOffline(s, steam, analyzeDesign(steam), 3600);
    expect(rep.stoppedBy).toBe("nofunds");
    expect(s.money).toBeGreaterThanOrEqual(0);
  });
});

describe("保存データ", () => {
  it("購入状況が往復する。古いデータ(購入情報なし)は初期状態になる", () => {
    const s = newGameState();
    s.money = 1e6;
    buy(s, "rank:stone"); buy(s, "board:1"); buy(s, "storage:1"); buy(s, "drill:1"); buy(s, "ore:iron");
    const back = parseGameState(JSON.parse(JSON.stringify(s)))!;
    expect(back.unlocks).toEqual(s.unlocks);
    expect(back.capacity).toBe(200);
    const legacy = parseGameState({ money: 10, inventory: {} })!;
    expect(legacy.unlocks.ranks).toEqual(["wood"]);
  });
  it("壊れたレベル・未知の id は無視される", () => {
    const p = parseGameState({ money: 0, unlocks: { ranks: ["stone", "ruby"], boardLevel: 99, drillLevel: -3, motors: "x" } })!;
    expect(p.unlocks.ranks).toEqual(["wood", "stone"]);
    expect(p.unlocks.boardLevel).toBe(3);
    expect(p.unlocks.drillLevel).toBe(0);
    expect(p.unlocks.motors).toEqual(["crank"]);
  });
});
