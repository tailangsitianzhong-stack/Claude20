import { MODULE, pitchRadius } from "../sim";

/** 最大の歯車 (32歯) の先端半径。アイコンの大きさの基準 */
const MAX_TIP = pitchRadius(32) + MODULE;

/**
 * 歯車の絵 (SVG 文字列)。3Dと同じ歯形で、実際の大きさの比で描く
 * (歯数が多いほど大きく見える)。size は最大の歯車の絵の一辺(px)。
 */
export function gearSvg(teeth: number, color: string, size = 56): string {
  const r = pitchRadius(teeth);
  const rootR = r - 1.25 * MODULE;
  const tipR = r + MODULE;
  const pitch = (Math.PI * 2) / teeth;
  const pts: string[] = [];
  const p = (radius: number, ang: number) => `${(Math.cos(ang) * radius).toFixed(3)},${(-Math.sin(ang) * radius).toFixed(3)}`;
  for (let k = 0; k < teeth; k++) {
    const c = k * pitch;
    pts.push(p(rootR, c - 0.28 * pitch), p(tipR, c - 0.14 * pitch), p(tipR, c + 0.14 * pitch), p(rootR, c + 0.28 * pitch), p(rootR, c + 0.5 * pitch));
  }
  const hole = 0.5;
  const px = Math.max(26, (tipR / MAX_TIP) * size);
  const v = tipR + 0.1;
  return (
    `<svg width="${px.toFixed(0)}" height="${px.toFixed(0)}" viewBox="${-v} ${-v} ${v * 2} ${v * 2}" aria-hidden="true">` +
    `<path fill="${color}" fill-rule="evenodd" d="M${pts.join("L")}Z M${hole},0 A${hole},${hole} 0 1,0 ${-hole},0 A${hole},${hole} 0 1,0 ${hole},0Z"/>` +
    `</svg>`
  );
}
