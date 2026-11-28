import balance from "../data/balance.json";

export interface Board {
  cols: number;
  rows: number;
}

/** 設計図 (盤面) の初期の大きさ (セル数)。購入で広がる (balance.json の boardLevels) */
export const BOARD: Board = { cols: balance.boardLevels[0].cols, rows: balance.boardLevels[0].rows };
/** 買える中で最大の盤面。保存データの検証に使う */
export const MAX_BOARD: Board = balance.boardLevels[balance.boardLevels.length - 1];
/** 同時に使える層の数 */
export const MAX_LAYERS = 3;
/** 置ける歯数。モジュール 0.5 で半径が整数になる 4 の倍数だけにして、グリッドで必ず噛み合わせられるようにする */
export const TEETH_OPTIONS = [8, 12, 16, 20, 24, 32];
