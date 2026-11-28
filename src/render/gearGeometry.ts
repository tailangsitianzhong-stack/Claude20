import * as THREE from "three";
import { MODULE, pitchRadius } from "../sim";

/** 歯車1枚の厚み (セル単位)。層の間隔 LAYER_PITCH より小さくする */
export const GEAR_THICKNESS = 0.3;
export const LAYER_PITCH = 0.5;
const HOLE_RADIUS = 0.18;

/**
 * 歯数からプロシージャルに歯車の3Dジオメトリを作る。
 * 歯の中心は局所角 0 から 2π/teeth ごとに並ぶ (位相は sim 側の phase で合わせる)。
 */
export function createGearGeometry(teeth: number): THREE.ExtrudeGeometry {
  const r = pitchRadius(teeth);
  const rootR = r - 1.25 * MODULE;
  const tipR = r + MODULE;
  const pitch = (Math.PI * 2) / teeth;

  const shape = new THREE.Shape();
  const pt = (radius: number, ang: number): [number, number] => [
    Math.cos(ang) * radius,
    Math.sin(ang) * radius,
  ];

  let first = true;
  const add = (radius: number, ang: number) => {
    const [x, y] = pt(radius, ang);
    if (first) {
      shape.moveTo(x, y);
      first = false;
    } else {
      shape.lineTo(x, y);
    }
  };

  for (let k = 0; k < teeth; k++) {
    const c = k * pitch;
    add(rootR, c - 0.28 * pitch);
    add(tipR, c - 0.14 * pitch);
    add(tipR, c + 0.14 * pitch);
    add(rootR, c + 0.28 * pitch);
    add(rootR, c + 0.5 * pitch); // 谷の中央 (円に近づける)
  }
  shape.closePath();

  const hole = new THREE.Path();
  hole.absarc(0, 0, HOLE_RADIUS, 0, Math.PI * 2, true);
  shape.holes.push(hole);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: GEAR_THICKNESS,
    bevelEnabled: false,
    curveSegments: 12,
  });
  geo.translate(0, 0, -GEAR_THICKNESS / 2);
  return geo;
}
