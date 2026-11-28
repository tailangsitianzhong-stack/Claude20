/** 設計図 (盤面) の大きさ (セル数)。P4 の購入で広げる想定 */
export const BOARD = { cols: 24, rows: 24 };
/** 同時に使える層の数 */
export const MAX_LAYERS = 3;
/** 置ける歯数。モジュール 0.5 で半径が整数になる 4 の倍数だけにして、グリッドで必ず噛み合わせられるようにする */
export const TEETH_OPTIONS = [8, 12, 16, 20, 24, 32];
