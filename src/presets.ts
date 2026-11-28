import type { Design } from "./sim";

export interface Preset {
  id: string;
  name: string;
  description: string;
  design: Design;
}

/** 2段減速: 8→24, 8→24 で総合 9:1。トルク重視 (層をまたいで同軸の歯車を使う) */
const reduction: Design = {
  motorId: "crank",
  motorGearId: "g1",
  drillGearId: "g4",
  gears: [
    { id: "g1", x: 3, y: 6, layer: 0, teeth: 8, rank: "bronze" },
    { id: "g2", x: 11, y: 6, layer: 0, teeth: 24, rank: "bronze" },
    { id: "g3", x: 11, y: 6, layer: 1, teeth: 8, rank: "bronze" },
    { id: "g4", x: 11, y: 14, layer: 1, teeth: 24, rank: "bronze" },
  ],
};

/** 1段のみ: 16→16 の等速。速いがトルクは増えない */
const direct: Design = {
  motorId: "water",
  motorGearId: "g1",
  drillGearId: "g3",
  gears: [
    { id: "g1", x: 4, y: 12, layer: 0, teeth: 16, rank: "stone" },
    { id: "g2", x: 12, y: 12, layer: 0, teeth: 16, rank: "stone" },
    { id: "g3", x: 20, y: 12, layer: 0, teeth: 16, rank: "stone" },
  ],
};

/** 3枚が互いに噛み合う → 回転方向が矛盾して噛み込む (エラー例) */
const jam: Design = {
  motorId: "crank",
  motorGearId: "g1",
  drillGearId: "g3",
  gears: [
    { id: "g1", x: 5, y: 5, layer: 0, teeth: 16, rank: "wood" },
    { id: "g2", x: 11, y: 5, layer: 0, teeth: 8, rank: "wood" },
    { id: "g3", x: 11, y: 13, layer: 0, teeth: 24, rank: "wood" },
  ],
};

/**
 * 入門: 木の歯車と手回しだけで組める 4:1 の2段減速 (8→16, 8→16)。
 * 出力は約 16Nm で、木の許容 20Nm に収まり、岩 (10Nm) を掘れる。最初に使う設計。
 */
const starter: Design = {
  motorId: "crank",
  motorGearId: "g1",
  drillGearId: "g4",
  gears: [
    { id: "g1", x: 4, y: 12, layer: 0, teeth: 8, rank: "wood" },
    { id: "g2", x: 10, y: 12, layer: 0, teeth: 16, rank: "wood" },
    { id: "g3", x: 10, y: 12, layer: 1, teeth: 8, rank: "wood" },
    { id: "g4", x: 16, y: 12, layer: 1, teeth: 16, rank: "wood" },
  ],
};

export const STARTER_PRESET: Preset = {
  id: "starter",
  name: "入門 (木・4倍)",
  description: "木の歯車と手回しだけ。8→16 を2段で回転 1/4、トルク約 3 倍 (岩を掘れる)",
  design: starter,
};

export const PRESETS: Preset[] = [
  {
    id: "reduction",
    name: "2段減速",
    description: "歯数 8→24 を2回。回転は 1/9、トルクは約9倍",
    design: reduction,
  },
  {
    id: "direct",
    name: "等速",
    description: "歯数 16→16→16。回転もトルクもそのまま",
    design: direct,
  },
  {
    id: "jam",
    name: "噛み込み例",
    description: "3枚が輪になり回転方向が矛盾する失敗例",
    design: jam,
  },
];

/** テンプレート一覧 (入門を先頭に) */
export const TEMPLATES: Preset[] = [STARTER_PRESET, ...PRESETS];
