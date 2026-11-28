# ギアマイナー (仮)

歯車で組んだ回転採掘機で岩・銅・鉄鉱石・金を掘り、売却して強化していく 3D タイクーンゲーム。
**スマホ優先**・個人/ローカルプレイ前提。Three.js + TypeScript + Vite。

## 開発

```bash
npm install --include=dev   # NODE_ENV=production の環境では --include=dev が必要
npm run dev                 # 開発サーバ (スマホからは同一ネットワークの URL で開く)
npm test                    # 歯車シミュレーションのテスト
npm run build               # 型チェック + 本番ビルド
```

## 現在の状態 (P0〜P4)

- `src/sim/` : 歯車シミュレーション (描画に依存しない純粋関数)
  - `analyze.ts` 噛み合い判定・回転比・トルク・効率・位相・噛み込み/過負荷/重なり検出
  - `mining.ts` トルクと鉱石の硬さから採掘量を求める
- `src/data/` : 歯車ランク・鉱石・動力源のバランス表 (JSON)
- `src/render/` : 歯車の3Dジオメトリ生成と、タッチ操作つきシーン
- `src/game/` : 盤面の編集ロジック・履歴・保存、採掘と換金 (`economy.ts`)、購入 (`shop.ts`)
- `src/ui/` : 画面 (スライド式セレクタ、設計/採掘画面)
- `src/presets.ts` : サンプル設計

詳しい計画は [docs/PLAN.md](docs/PLAN.md)。
