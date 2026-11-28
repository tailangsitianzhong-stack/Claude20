import balance from "../data/balance.json";
import {
  MOTORS,
  ORES,
  RANKS,
  type Design,
} from "../sim";
import { capacityOf, hasMotor, hasOre, hasRank, type GameState } from "./economy";

export type ShopCategory = "gear" | "motor" | "board" | "storage" | "drill" | "mine";

export const SHOP_TABS: Array<{ id: ShopCategory; label: string }> = [
  { id: "gear", label: "歯車" },
  { id: "motor", label: "動力" },
  { id: "board", label: "設計図" },
  { id: "storage", label: "倉庫" },
  { id: "drill", label: "ドリル" },
  { id: "mine", label: "鉱山" },
];

export interface ShopItem {
  /** 例: rank:stone / motor:water / board:2 / storage:1 / drill:1 / ore:iron */
  id: string;
  category: ShopCategory;
  name: string;
  description: string;
  price: number;
  /** 段階式の強化 (設計図・倉庫・ドリル) の段階。それ以外は undefined */
  level?: number;
}

const rankDesc: Record<string, string> = {
  wood: "最初から使える。軽い負荷向け",
  stone: "許容トルクと効率が上がる",
  bronze: "中盤の主力。鉄鉱石を狙える",
  iron: "高トルクに耐える",
  steel: "硬い金にも耐える",
  titanium: "最高効率・最高強度",
};
const motorDesc: Record<string, string> = {
  crank: "最初から使える。費用ゼロ",
  water: "トルクが大きい。運転費は小さい",
  steam: "トルクも回転も大きい。燃料費がかかる",
  electric: "最強の動力。運転費も高い",
};

/** 全商品。初期状態で持っているもの (価格 0) も含む */
export function catalog(): ShopItem[] {
  const items: ShopItem[] = [];
  for (const r of RANKS) {
    items.push({ id: `rank:${r.id}`, category: "gear", name: `${r.name}の歯車`, price: r.price,
      description: `${rankDesc[r.id] ?? ""} (効率${(r.efficiency * 100).toFixed(0)}% ・許容${r.maxTorque}Nm)` });
  }
  for (const m of MOTORS) {
    items.push({ id: `motor:${m.id}`, category: "motor", name: m.name, price: m.price,
      description: `${motorDesc[m.id] ?? ""} (${m.ratedTorque}Nm ・${m.ratedRpm}rpm ・運転費 ¥${m.upkeep}/秒)` });
  }
  balance.boardLevels.forEach((b, i) => {
    items.push({ id: `board:${i}`, category: "board", level: i, price: b.price,
      name: `設計図 ${b.cols}×${b.rows}`, description: i === 0 ? "最初の盤面" : "盤面が広がり、歯車をたくさん置ける" });
  });
  balance.storageLevels.forEach((st, i) => {
    items.push({ id: `storage:${i}`, category: "storage", level: i, price: st.price,
      name: `倉庫 ${st.capacity}個`, description: i === 0 ? "最初の倉庫" : "満杯で止まるまで長く掘れる" });
  });
  balance.drillLevels.forEach((d, i) => {
    items.push({ id: `drill:${i}`, category: "drill", level: i, price: d.price,
      name: d.name, description: i === 0 ? "最初のドリル" : `1回転あたりの採掘量が ${d.mult} 倍` });
  });
  for (const o of ORES) {
    const price = (balance.oreUnlock as Record<string, number>)[o.id] ?? 0;
    items.push({ id: `ore:${o.id}`, category: "mine", name: `${o.name}の鉱脈`, price,
      description: price === 0 ? "最初から掘れる" : `硬さ ${o.hardness}Nm ・1個 ¥${o.value}` });
  }
  return items;
}

export const itemById = (id: string): ShopItem | undefined => catalog().find((i) => i.id === id);

export function isOwned(s: GameState, item: ShopItem): boolean {
  const [kind, key] = item.id.split(":");
  switch (kind) {
    case "rank": return hasRank(s, key);
    case "motor": return hasMotor(s, key);
    case "ore": return hasOre(s, key);
    case "board": return s.unlocks.boardLevel >= item.level!;
    case "storage": return s.unlocks.storageLevel >= item.level!;
    case "drill": return s.unlocks.drillLevel >= item.level!;
    default: return false;
  }
}

/** 段階式は1つ前の段階を持っていないと買えない */
function previousMissing(s: GameState, item: ShopItem): string | null {
  if (item.level === undefined || item.level === 0) return null;
  const prev = catalog().find((i) => i.category === item.category && i.level === item.level! - 1)!;
  return isOwned(s, prev) ? null : `先に「${prev.name}」が必要です`;
}

export type BuyCheck = { ok: true } | { ok: false; reason: string };

export function canBuy(s: GameState, item: ShopItem): BuyCheck {
  if (isOwned(s, item)) return { ok: false, reason: "購入済みです" };
  const prev = previousMissing(s, item);
  if (prev) return { ok: false, reason: prev };
  if (s.money < item.price) return { ok: false, reason: "お金が足りません" };
  return { ok: true };
}

/** 購入する。成功なら true。state を直接書き換える */
export function buy(s: GameState, itemId: string): BuyCheck {
  const item = itemById(itemId);
  if (!item) return { ok: false, reason: "その商品はありません" };
  const check = canBuy(s, item);
  if (!check.ok) return check;
  s.money -= item.price;
  const [kind, key] = item.id.split(":");
  switch (kind) {
    case "rank": s.unlocks.ranks.push(key); break;
    case "motor": s.unlocks.motors.push(key); break;
    case "ore": s.unlocks.ores.push(key); break;
    case "board": s.unlocks.boardLevel = item.level!; break;
    case "storage": s.unlocks.storageLevel = item.level!; s.capacity = capacityOf(s.unlocks); break;
    case "drill": s.unlocks.drillLevel = item.level!; break;
  }
  return { ok: true };
}

/** 段階式カテゴリで次に買える商品 (最大なら undefined) */
export function nextLevel(s: GameState, category: "board" | "storage" | "drill"): ShopItem | undefined {
  return catalog().find((i) => i.category === category && !isOwned(s, i));
}

/**
 * 古い保存データ (全部使えた版) の設計に使われている素材・動力源を、持っていることにする。
 * 設計が使えなくなって失われるのを防ぐための救済。
 */
export function grantUsed(s: GameState, design: Design): boolean {
  let changed = false;
  for (const g of design.gears) if (!hasRank(s, g.rank)) { s.unlocks.ranks.push(g.rank); changed = true; }
  if (!hasMotor(s, design.motorId)) { s.unlocks.motors.push(design.motorId); changed = true; }
  return changed;
}

/** テンプレートに未所持の素材・動力源が含まれるとき、持っている中で最も良いものに置き換える */
export function fitDesignToOwned(design: Design, s: GameState): { design: Design; replaced: string[] } {
  const replaced: string[] = [];
  const out: Design = structuredClone(design);
  const rankOrder = RANKS.map((r) => r.id);
  const bestRank = (max: string) => {
    const limit = rankOrder.indexOf(max as never);
    for (let i = limit; i >= 0; i--) if (hasRank(s, rankOrder[i])) return rankOrder[i];
    return "wood";
  };
  for (const g of out.gears) {
    if (!hasRank(s, g.rank)) {
      const to = bestRank(g.rank);
      const name = (id: string) => RANKS.find((r) => r.id === id)!.name;
      const note = `${name(g.rank)}→${name(to)}`;
      if (!replaced.includes(note)) replaced.push(note);
      g.rank = to as never;
    }
  }
  if (!hasMotor(s, out.motorId)) {
    const order = MOTORS.map((m) => m.id);
    let to = "crank";
    for (let i = order.indexOf(out.motorId); i >= 0; i--) if (hasMotor(s, order[i])) { to = order[i]; break; }
    const name = (id: string) => MOTORS.find((m) => m.id === id)!.name;
    replaced.push(`${name(out.motorId)}→${name(to)}`);
    out.motorId = to;
  }
  return { design: out, replaced };
}
