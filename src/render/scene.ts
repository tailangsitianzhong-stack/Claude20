import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { getRank, type Analysis, type Design } from "../sim";
import { GEAR_THICKNESS, LAYER_PITCH, createGearGeometry } from "./gearGeometry";

/** 見た目の回転が速すぎて歯が見えなくなるのを防ぐ上限 (最速の軸の rpm) */
const MAX_VISUAL_RPM = 80;

interface GearView {
  id: string;
  mesh: THREE.Mesh;
  ratio: number;
  phase: number;
  material: THREE.MeshStandardMaterial;
  overloaded: boolean;
  error: boolean;
  powered: boolean;
}

export class GearScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private root = new THREE.Group();
  private geoCache = new Map<number, THREE.ExtrudeGeometry>();
  private views: GearView[] = [];
  private motorAngle = 0;
  private visualRpmScale = 1;
  private spinning = false;
  private motorRpm = 0;
  private paused = false;
  /** UI (パネル/ボタン) に隠れる上下の高さ(px)。残りの領域の中央に3Dを映す */
  private insetTop = 0;
  private insetBottom = 0;
  private lastBounds: { center: THREE.Vector3; size: THREE.Vector2 } | null = null;
  private last = performance.now();
  private raf = 0;

  constructor(private canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.scene.background = new THREE.Color(0x12161c);

    this.camera = new THREE.PerspectiveCamera(45, 1, 0.1, 500);
    this.camera.position.set(8, -14, 22);

    this.scene.add(new THREE.HemisphereLight(0xdfe9ff, 0x2a2018, 1.1));
    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    sun.position.set(10, -8, 25);
    this.scene.add(sun);
    const rim = new THREE.DirectionalLight(0x88aaff, 0.8);
    rim.position.set(-12, 10, -6);
    this.scene.add(rim);

    this.scene.add(this.root);

    // 1本指で回転、2本指でズーム/パン (スマホ前提)
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.1;
    this.controls.minDistance = 6;
    this.controls.maxDistance = 80;
    this.controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
    // 触り始めたら、以降のリサイズでカメラを勝手に戻さない
    this.controls.addEventListener("start", () => { this.userMoved = true; });

    window.addEventListener("resize", this.resize);
    this.resize();
    this.raf = requestAnimationFrame(this.loop);
  }

  /** パネル等で隠れる高さを伝える。3D表示の中心を空き領域の中央へずらす */
  setInsets(top: number, bottom: number): void {
    this.insetTop = top;
    this.insetBottom = bottom;
    this.resize();
  }

  setPaused(p: boolean): void {
    this.paused = p;
  }

  isPaused(): boolean {
    return this.paused;
  }

  /** 設計と解析結果を3Dに反映する */
  setDesign(design: Design, analysis: Analysis): void {
    for (const v of this.views) v.material.dispose();
    this.root.clear();
    this.views = [];
    this.motorAngle = 0;

    const errorIds = new Set(analysis.errors.flatMap((e) => e.gearIds));
    const axles = new Map<string, { x: number; y: number; min: number; max: number }>();

    for (const g of design.gears) {
      const st = analysis.gears.get(g.id)!;
      const rank = getRank(g.rank);
      const tint = new THREE.Color(rank.color).multiplyScalar(0.8 + 0.2 * Math.min(g.layer, 3));
      const material = new THREE.MeshStandardMaterial({
        color: tint,
        metalness: 0.65,
        roughness: 0.45,
        emissive: new THREE.Color(0x000000),
      });
      const geo = this.geometryFor(g.teeth);
      const mesh = new THREE.Mesh(geo, material);
      mesh.position.set(g.x, g.y, g.layer * LAYER_PITCH);
      this.root.add(mesh);
      this.views.push({
        id: g.id,
        mesh,
        ratio: st.ratio,
        phase: st.phase,
        material,
        overloaded: st.overloaded,
        error: errorIds.has(g.id),
        powered: st.powered,
      });

      const key = `${g.x},${g.y}`;
      const ax = axles.get(key) ?? { x: g.x, y: g.y, min: g.layer, max: g.layer };
      ax.min = Math.min(ax.min, g.layer);
      ax.max = Math.max(ax.max, g.layer);
      axles.set(key, ax);
    }

    const axleMat = new THREE.MeshStandardMaterial({ color: 0xcfd6dd, metalness: 0.8, roughness: 0.3 });
    for (const ax of axles.values()) {
      const len = (ax.max - ax.min) * LAYER_PITCH + GEAR_THICKNESS + 0.5;
      const cyl = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, len, 16), axleMat);
      cyl.rotation.x = Math.PI / 2;
      cyl.position.set(ax.x, ax.y, ((ax.min + ax.max) / 2) * LAYER_PITCH);
      this.root.add(cyl);
    }

    this.addMarker(design, design.motorGearId, 0x35c46b, "motor");
    this.addMarker(design, design.drillGearId, 0xf2a93b, "drill");

    // 背景グリッド (xy 平面)
    const bounds = this.bounds(design);
    const size = Math.ceil(Math.max(bounds.size.x, bounds.size.y) + 12);
    const grid = new THREE.GridHelper(size * 2, size * 2, 0x3a4658, 0x232b37);
    grid.rotation.x = Math.PI / 2;
    grid.position.set(bounds.center.x, bounds.center.y, -0.6);
    this.root.add(grid);

    // 回転の見た目速度
    const maxRpm = Math.max(0, ...[...analysis.gears.values()].map((s) => Math.abs(s.rpm)));
    this.motorRpm = analysis.motor?.rpm ?? 0;
    this.visualRpmScale = maxRpm > MAX_VISUAL_RPM ? MAX_VISUAL_RPM / maxRpm : 1;
    this.spinning = analysis.ok;

    this.lastBounds = bounds;
    this.userMoved = false;
    this.frameCamera(bounds);
    this.applyAngles();
  }

  private addMarker(design: Design, gearId: string, color: number, kind: "motor" | "drill"): void {
    const g = design.gears.find((x) => x.id === gearId);
    if (!g) return;
    // 同じ軸の最前面 (層の最大) の外側に付ける
    const maxLayer = Math.max(...design.gears.filter((o) => o.x === g.x && o.y === g.y).map((o) => o.layer));
    const z = maxLayer * LAYER_PITCH + GEAR_THICKNESS / 2 + 0.25;
    const mat = new THREE.MeshStandardMaterial({ color, metalness: 0.2, roughness: 0.5, emissive: color, emissiveIntensity: 0.25 });
    const geo =
      kind === "motor"
        ? new THREE.CylinderGeometry(0.45, 0.45, 0.5, 20)
        : new THREE.ConeGeometry(0.5, 1.1, 20);
    const m = new THREE.Mesh(geo, mat);
    m.rotation.x = Math.PI / 2;
    m.position.set(g.x, g.y, z + (kind === "drill" ? 0.4 : 0));
    this.root.add(m);
  }

  private geometryFor(teeth: number): THREE.ExtrudeGeometry {
    let geo = this.geoCache.get(teeth);
    if (!geo) {
      geo = createGearGeometry(teeth);
      this.geoCache.set(teeth, geo);
    }
    return geo;
  }

  private bounds(design: Design): { center: THREE.Vector3; size: THREE.Vector2 } {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const g of design.gears) {
      const r = (g.teeth * 0.5) / 2 + 0.5;
      minX = Math.min(minX, g.x - r);
      maxX = Math.max(maxX, g.x + r);
      minY = Math.min(minY, g.y - r);
      maxY = Math.max(maxY, g.y + r);
    }
    if (!isFinite(minX)) { minX = minY = -5; maxX = maxY = 5; }
    return {
      center: new THREE.Vector3((minX + maxX) / 2, (minY + maxY) / 2, 0),
      size: new THREE.Vector2(maxX - minX, maxY - minY),
    };
  }

  private frameCamera(b: { center: THREE.Vector3; size: THREE.Vector2 }): void {
    const t = Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2);
    const h = this.canvas.clientHeight || window.innerHeight;
    const availFrac = Math.max(0.3, (h - this.insetTop - this.insetBottom) / h);
    // 横幅と、UI に隠れていない縦の範囲の両方に収まる距離 (傾斜ぶんの余裕 1.2 倍)
    const halfW = b.size.x / 2 + 1.5;
    const halfH = (b.size.y / 2 + 1.5) * 1.2;
    const dist = Math.max(10, halfW / (t * this.camera.aspect), halfH / (t * availFrac));
    this.controls.target.copy(b.center);
    this.camera.position.set(b.center.x + dist * 0.25, b.center.y - dist * 0.45, dist * 0.85);
    this.controls.update();
  }

  private applyAngles(): void {
    for (const v of this.views) {
      v.mesh.rotation.z = v.phase + v.ratio * this.motorAngle;
    }
  }

  private userMoved = false;

  private resize = (): void => {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // 空き領域の中央へ表示をずらす (正の値で下へ)
    const shift = (this.insetTop - this.insetBottom) / 2;
    this.camera.setViewOffset(w, h, 0, -shift, w, h);
    this.camera.updateProjectionMatrix();
    if (this.lastBounds && !this.userMoved) this.frameCamera(this.lastBounds);
  };

  private loop = (now: number): void => {
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;

    if (this.spinning && !this.paused) {
      const rps = (this.motorRpm / 60) * this.visualRpmScale;
      this.motorAngle += rps * Math.PI * 2 * dt;
      this.applyAngles();
    }

    const pulse = 0.5 + 0.5 * Math.sin(now / 160);
    for (const v of this.views) {
      let e = 0x000000;
      if (v.error) e = scaleColor(0xff2020, 0.35 + 0.5 * pulse);
      else if (v.overloaded) e = scaleColor(0xff7a00, 0.2 + 0.4 * pulse);
      v.material.emissive.setHex(e);
    }

    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    this.raf = requestAnimationFrame(this.loop);
  };

  dispose(): void {
    cancelAnimationFrame(this.raf);
    window.removeEventListener("resize", this.resize);
    this.controls.dispose();
    for (const g of this.geoCache.values()) g.dispose();
    this.renderer.dispose();
  }
}

function scaleColor(hex: number, k: number): number {
  const r = Math.min(255, Math.round(((hex >> 16) & 255) * k));
  const g = Math.min(255, Math.round(((hex >> 8) & 255) * k));
  const b = Math.min(255, Math.round((hex & 255) * k));
  return (r << 16) | (g << 8) | b;
}
