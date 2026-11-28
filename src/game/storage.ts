import type { Design } from "../sim";
import { parseDesign } from "./editor";
import { parseGameState, type GameState } from "./economy";

const KEY = "gm.design.v1";

/** 保存できない環境 (プライベートモード等) でも動くよう、失敗は無視する */
export function saveDesign(d: Design): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(d));
  } catch {
    /* 無視 */
  }
}

export function loadDesign(): Design | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? parseDesign(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

const GAME_KEY = "gm.game.v1";

export function saveGame(g: GameState): void {
  try {
    localStorage.setItem(GAME_KEY, JSON.stringify(g));
  } catch {
    /* 無視 */
  }
}

export function loadGame(): GameState | null {
  try {
    const raw = localStorage.getItem(GAME_KEY);
    return raw ? parseGameState(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}
