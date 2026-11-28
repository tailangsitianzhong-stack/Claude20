import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { getRank, pitchRadius, type Analysis, type Design, type RankId } from "../sim";
import { BOARD, type Board } from "../game/board";
import { GEAR_THICKNESS, LAYER_PITCH, createGearGeometry } from "./gearGeometry";

/** 見た目の回転が速すぎて歯が見えなくなるのを防ぐ上限 (最速の軸の rpm) */
const MAX_VISUAL_RPM = 80;
/** 設計モードで、いま編集していない層を薄く描く */
const DIM_OPACITY = 0.42;

export type ViewMode = "design" | "observe";

export interface GhostSpec {
  teeth: number;
  rank: RankId;
  x: number;
  y: number;
  layer: number;
  ok: boolean;
}

/** 機械の稼働状態 (ゲーム側から渡す) */
export interface MachineView {
  /** 歯車を回すか */
  spin: boolean;
  /** 掘削中 (ドリル先の鉱石が震える) */
  mining: boolean;
  /** 失速中 (ドリル先の鉱石が赤く点滅) */
  stalled: boolean;
  /** 狙っている鉱石の色 */
  oreColor: number;
}

interface GearView {
  id: string;
  layer: number;
  mesh: THREE.Mesh;
  ratio: number;
  phase: number;
  material: THREE.MeshStandardMaterial;
  overloaded: boolean;
  error: boolean;
  broken: boolean;
}

interface Bounds {
  center: THREE.Vector3;
  size: THREE.Vector2;
}

export class GearScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private root = new THREE.Group();
  private geoCache = new Map<number, THREE.ExtrudeGeometry>();
  private views: GearView[] = [];
  private ghost: THREE.Mesh | null = null;
  private ghostMat = new THREE.MeshStandardMaterial({ transparent: true, opacity: 0.65, metalness: 0.2, roughness: 0.6 });
  private raycaster = new THREE.Raycaster();
  /** 選択中の歯車を囲む輪 (エラー等の発光とは別に、選択だけは常に分かるようにする) */
  private selRing = new THREE.Mesh(
    new THREE.RingGeometry(1, 1.07, 72),
    new THREE.MeshBasicMaterial({ color: 0x4da3ff, transparent: true, opacity: 0.95, depthTest: false }),
  );

  private board: Board = BOARD;
  private boardGroup: THREE.Group | null = null;
  private design: Design | null = null;
  private mode: ViewMode = "design";
  private activeLayer = 0;
  private selectedId: string | null = null;

  private machine: MachineView = { spin: true, mining: false, stalled: false, oreColor: 0x7d7468 };
  private chunk: THREE.Mesh | null = null;
  private chunkBase = new THREE.Vector3();
  private chunkMat = new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0.1, flatShading: true });
  private chunkGeo = new THREE.DodecahedronGeometry(0.6);

  private motorAngle = 0;
  private visualRpmScale = 1;
  private motorRpm = 0;
  private paused = false;
  /** UI (パネル/ボタン) に隠れる上下の高さ(px)。残りの領域の中央に3Dを映す */
  private insetTop = 0;
  private insetBottom = 0;
  private userMoved = false;
  private last = performance.now();
  private raf = 0;

  constructor(private canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.scene.background = new THREE.Color(0x12161c);

    this.camera = new THREE.PerspectiveCamera(45, 1, 0.1, 500);
    this.camera.position.set(this.board.cols / 2, this.board.rows / 2, 40);

    this.scene.add(new THREE.HemisphereLight(0xdfe9ff, 0x2a2018, 1.1));
    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    sun.position.set(10, -8, 25);
    this.scene.add(sun);
    const rim = new THREE.DirectionalLight(0x88aaff, 0.8);
    rim.position.set(-12, 10, -6);
    this.scene.add(rim);

    this.selRing.visible = false;
    this.selRing.renderOrder = 10;
    this.scene.add(this.selRing);
    this.boardGroup = this.buildBoard();
    this.scene.add(this.boardGroup);
    this.scene.add(this.root);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.1;
    this.controls.minDistance = 6;
    this.controls.maxDistance = 80;
    this.controls.screenSpacePanning = true;
    // 触り始めたら、以降のリサイズでカメラを勝手に戻さない
    this.controls.addEventListener("start", () => { this.userMoved = true; });
    this.applyControlsMode();

    window.addEventListener("resize", this.resize);
    this.resize();
    this.raf = requestAnimationFrame(this.loop);
  }

  // ---- 公開 API -----------------------------------------------------------

  setPaused(p: boolean): void { this.paused = p; }
  isPaused(): boolean { return this.paused; }
  getMode(): ViewMode { return this.mode; }

  /** パネル等で隠れる高さを伝える。3D表示の中心を空き領域の中央へずらす */
  setInsets(top: number, bottom: number): void {
    this.insetTop = top;
    this.insetBottom = bottom;
    this.resize();
  }

  /** 盤面の大きさを変える (購入で広がる)。カメラは呼び出し側で合わせ直す */
  setBoard(board: Board): void {
    if (board.cols === this.board.cols && board.rows === this.board.rows) return;
    this.board = board;
    if (this.boardGroup) {
      this.scene.remove(this.boardGroup);
      this.boardGroup.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose();
        (m.material as THREE.Material | undefined)?.dispose();
      });
    }
    this.boardGroup = this.buildBoard();
    this.scene.add(this.boardGroup);
    this.userMoved = false;
    this.frameCamera();
  }

  setViewMode(mode: ViewMode): void {
    if (this.mode === mode) return;
    this.mode = mode;
    this.applyControlsMode();
    this.applyLayerStyle();
    this.updateSelRing();
    this.userMoved = false;
    this.frameCamera();
  }

  /** 設計モードで編集中の層 (他の層は薄く表示) */
  setActiveLayer(layer: number): void {
    if (this.activeLayer === layer) return;
    this.activeLayer = layer;
    this.applyLayerStyle();
  }

  setMachine(m: MachineView): void {
    this.machine = m;
  }

  setSelected(id: string | null): void {
    this.selectedId = id;
    this.updateSelRing();
  }

  private updateSelRing(): void {
    const g = this.design?.gears.find((x) => x.id === this.selectedId);
    if (!g) {
      this.selRing.visible = false;
      return;
    }
    const r = pitchRadius(g.teeth) + 0.9;
    this.selRing.scale.set(r, r, 1);
    this.selRing.position.set(g.x, g.y, g.layer * LAYER_PITCH + 0.25);
    this.selRing.visible = this.mode === "design";
  }

  /** 置く前/移動中のプレビュー。null で消す */
  setGhost(spec: GhostSpec | null): void {
    if (!spec) {
      if (this.ghost) this.ghost.visible = false;
      return;
    }
    if (!this.ghost) {
      this.ghost = new THREE.Mesh(this.geometryFor(spec.teeth), this.ghostMat);
      this.scene.add(this.ghost);
    }
    this.ghost.geometry = this.geometryFor(spec.teeth);
    this.ghostMat.color.set(spec.ok ? 0x3ddc84 : 0xff5a4e);
    this.ghostMat.emissive.set(spec.ok ? 0x0b3d20 : 0x4d0f0a);
    this.ghost.position.set(spec.x, spec.y, spec.layer * LAYER_PITCH + 0.02);
    this.ghost.visible = true;
  }

  /** 設計と解析結果を3Dに反映する。reframe でカメラも合わせ直す */
  setDesign(design: Design, analysis: Analysis, opts: { reframe?: boolean; broken?: Set<string> } = {}): void {
    this.design = design;
    this.chunk = null;
    for (const v of this.views) v.material.dispose();
    this.root.clear();
    this.views = [];

    const errorIds = new Set(analysis.errors.flatMap((e) => e.gearIds));
    const axles = new Map<string, { x: number; y: number; min: number; max: number }>();

    for (const g of design.gears) {
      const st = analysis.gears.get(g.id)!;
      const rank = getRank(g.rank);
      const broken = opts.broken?.has(g.id) ?? false;
      const tint = new THREE.Color(rank.color).multiplyScalar((0.8 + 0.2 * Math.min(g.layer, 3)) * (broken ? 0.3 : 1));
      const material = new THREE.MeshStandardMaterial({
        color: tint,
        metalness: 0.65,
        roughness: 0.45,
        emissive: new THREE.Color(0x000000),
      });
      const mesh = new THREE.Mesh(this.geometryFor(g.teeth), material);
      mesh.position.set(g.x, g.y, g.layer * LAYER_PITCH);
      this.root.add(mesh);
      this.views.push({
        id: g.id,
        layer: g.layer,
        mesh,
        ratio: st.ratio,
        phase: st.phase,
        material,
        overloaded: st.overloaded,
        error: errorIds.has(g.id),
        broken,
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

    // 回転の見た目速度
    const maxRpm = Math.max(0, ...[...analysis.gears.values()].map((s) => Math.abs(s.rpm)));
    this.motorRpm = analysis.motor?.rpm ?? 0;
    this.visualRpmScale = maxRpm > MAX_VISUAL_RPM ? MAX_VISUAL_RPM / maxRpm : 1;

    this.applyLayerStyle();
    this.applyAngles();
    this.updateSelRing();
    if (opts.reframe) {
      this.userMoved = false;
      this.frameCamera();
    }
  }

  /**
   * 画面座標 (client) にある歯車の id。編集中の層を優先し、無ければ上の層から探す。
   * メッシュへのレイキャストだと軸穴で外れるので、各層の平面上の位置と歯車の半径で判定する。
   */
  pickGear(clientX: number, clientY: number): string | null {
    const gears = this.design?.gears ?? [];
    if (gears.length === 0) return null;
    this.setRay(clientX, clientY);
    const layers = [...new Set(gears.map((g) => g.layer))].sort((a, b) => b - a);
    const order = [this.activeLayer, ...layers.filter((l) => l !== this.activeLayer)];
    const p = new THREE.Vector3();
    for (const layer of order) {
      const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -layer * LAYER_PITCH);
      if (!this.raycaster.ray.intersectPlane(plane, p)) continue;
      let best: { id: string; d: number } | null = null;
      for (const g of gears) {
        if (g.layer !== layer) continue;
        const d = Math.hypot(g.x - p.x, g.y - p.y);
        if (d <= pitchRadius(g.teeth) + 0.5 && (!best || d < best.d)) best = { id: g.id, d };
      }
      if (best) return best.id;
    }
    return null;
  }

  /** 画面座標を、指定した層の平面上の最寄りの格子点にする。平面と交わらなければ null */
  pickCell(clientX: number, clientY: number, layer: number): { x: number; y: number } | null {
    this.setRay(clientX, clientY);
    const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -layer * LAYER_PITCH);
    const p = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(plane, p)) return null;
    return { x: Math.round(p.x), y: Math.round(p.y) };
  }

  /** 格子点が画面のどこに映るか (動作確認用) */
  cellToScreen(x: number, y: number, layer: number): { x: number; y: number } {
    const v = new THREE.Vector3(x, y, layer * LAYER_PITCH).project(this.camera);
    const r = this.canvas.getBoundingClientRect();
    return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    window.removeEventListener("resize", this.resize);
    this.controls.dispose();
    for (const g of this.geoCache.values()) g.dispose();
    this.ghostMat.dispose();
    this.chunkMat.dispose();
    this.chunkGeo.dispose();
    this.renderer.dispose();
  }

  // ---- 内部 ---------------------------------------------------------------

  private setRay(clientX: number, clientY: number): void {
    const r = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
  }

  private buildBoard(): THREE.Group {
    const { cols, rows } = this.board;
    const g = new THREE.Group();
    const z = -0.6;

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(cols, rows),
      new THREE.MeshBasicMaterial({ color: 0x182029 }),
    );
    floor.position.set(cols / 2, rows / 2, z - 0.01);
    g.add(floor);

    const lines = (color: number, pick: (i: number) => boolean) => {
      const pts: number[] = [];
      for (let i = 0; i <= cols; i++) if (pick(i)) pts.push(i, 0, z, i, rows, z);
      for (let j = 0; j <= rows; j++) if (pick(j)) pts.push(0, j, z, cols, j, z);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
      return new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color }));
    };
    g.add(lines(0x252e3a, (i) => i % 4 !== 0));
    g.add(lines(0x3a4658, (i) => i % 4 === 0));
    return g;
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

    if (kind === "drill") {
      // ドリル先の鉱石 (狙っている鉱石の色)。掘削中は震え、失速で赤く点滅する
      const chunk = new THREE.Mesh(this.chunkGeo, this.chunkMat);
      this.chunkBase.set(g.x, g.y, z + 0.4 + 0.55 + 0.55);
      chunk.position.copy(this.chunkBase);
      this.root.add(chunk);
      this.chunk = chunk;
    }
  }

  private geometryFor(teeth: number): THREE.ExtrudeGeometry {
    let geo = this.geoCache.get(teeth);
    if (!geo) {
      geo = createGearGeometry(teeth);
      this.geoCache.set(teeth, geo);
    }
    return geo;
  }

  /** 設計モードでは編集中でない層を薄くする */
  private applyLayerStyle(): void {
    for (const v of this.views) {
      const dim = this.mode === "design" && v.layer !== this.activeLayer;
      const m = v.material;
      if (m.transparent !== dim) {
        m.transparent = dim;
        m.needsUpdate = true;
      }
      m.opacity = dim ? DIM_OPACITY : 1;
      m.depthWrite = !dim;
    }
  }

  private applyControlsMode(): void {
    const c = this.controls;
    if (this.mode === "design") {
      // 1本指は配置・選択に使う。2本指でズーム/移動
      c.enableRotate = false;
      c.touches = { ONE: null, TWO: THREE.TOUCH.DOLLY_PAN };
      c.mouseButtons = { LEFT: null, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
    } else {
      c.enableRotate = true;
      c.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
      c.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
    }
  }

  private gearBounds(): Bounds {
    const gears = this.design?.gears ?? [];
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const g of gears) {
      const r = pitchRadius(g.teeth) + 0.5;
      minX = Math.min(minX, g.x - r);
      maxX = Math.max(maxX, g.x + r);
      minY = Math.min(minY, g.y - r);
      maxY = Math.max(maxY, g.y + r);
    }
    if (!isFinite(minX)) return this.boardBounds();
    return {
      center: new THREE.Vector3((minX + maxX) / 2, (minY + maxY) / 2, 0),
      size: new THREE.Vector2(maxX - minX, maxY - minY),
    };
  }

  private boardBounds(): Bounds {
    return {
      center: new THREE.Vector3(this.board.cols / 2, this.board.rows / 2, 0),
      size: new THREE.Vector2(this.board.cols, this.board.rows),
    };
  }

  /** 設計モードは盤面全体を真上から、観察モードは歯車全体を斜めから映す */
  private frameCamera(): void {
    const b = this.mode === "design" ? this.boardBounds() : this.gearBounds();
    const t = Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2);
    const h = this.canvas.clientHeight || window.innerHeight;
    const availFrac = Math.max(0.3, (h - this.insetTop - this.insetBottom) / h);
    const tilt = this.mode === "design" ? 1.05 : 1.2; // 観察は傾斜ぶんの余裕
    const halfW = b.size.x / 2 + 1;
    const halfH = (b.size.y / 2 + 1) * tilt;
    const dist = Math.max(10, halfW / (t * this.camera.aspect), halfH / (t * availFrac));
    this.controls.target.copy(b.center);
    if (this.mode === "design") {
      this.camera.position.set(b.center.x, b.center.y, dist);
    } else {
      this.camera.position.set(b.center.x + dist * 0.25, b.center.y - dist * 0.45, dist * 0.85);
    }
    this.controls.update();
  }

  private applyAngles(): void {
    for (const v of this.views) {
      v.mesh.rotation.z = v.phase + v.ratio * this.motorAngle;
    }
  }

  private resize = (): void => {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // 空き領域の中央へ表示をずらす (正の値で下へ)
    const shift = (this.insetTop - this.insetBottom) / 2;
    this.camera.setViewOffset(w, h, 0, -shift, w, h);
    this.camera.updateProjectionMatrix();
    if (!this.userMoved) this.frameCamera();
  };

  private loop = (now: number): void => {
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;

    if (this.machine.spin && !this.paused) {
      const rps = (this.motorRpm / 60) * this.visualRpmScale;
      this.motorAngle += rps * Math.PI * 2 * dt;
      this.applyAngles();
    }

    const pulse = 0.5 + 0.5 * Math.sin(now / 160);
    for (const v of this.views) {
      let e = 0x000000;
      if (v.broken) e = 0x2a0000;
      else if (v.error) e = scaleColor(0xff2020, 0.35 + 0.5 * pulse);
      else if (v.overloaded) e = scaleColor(0xff7a00, 0.2 + 0.4 * pulse);
      v.material.emissive.setHex(e);
    }

    if (this.chunk) {
      const m = this.machine;
      this.chunkMat.color.setHex(m.oreColor);
      this.chunkMat.emissive.setHex(m.stalled ? scaleColor(0xff2020, 0.3 + 0.7 * pulse) : 0x000000);
      const shake = m.mining ? 0.07 : m.stalled ? 0.03 : 0;
      this.chunk.position.set(
        this.chunkBase.x + (Math.random() - 0.5) * shake,
        this.chunkBase.y + (Math.random() - 0.5) * shake,
        this.chunkBase.z + (m.mining ? 0.12 * Math.sin(now / 90) : 0),
      );
      if (m.mining) this.chunk.rotation.z += dt * 2;
    }

    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    this.raf = requestAnimationFrame(this.loop);
  };
}

function scaleColor(hex: number, k: number): number {
  const r = Math.min(255, Math.round(((hex >> 16) & 255) * k));
  const g = Math.min(255, Math.round(((hex >> 8) & 255) * k));
  const b = Math.min(255, Math.round((hex & 255) * k));
  return (r << 16) | (g << 8) | b;
}
