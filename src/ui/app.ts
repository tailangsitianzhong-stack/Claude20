import { BOARD, MAX_LAYERS, TEETH_OPTIONS } from "../game/board";
import {
  DesignStore, addGear, emptyDesign, removeGear, setDrillGear, setMotor, setMotorGear,
  updateGear, validatePlacement, type GearSpec,
} from "../game/editor";
import { loadDesign, saveDesign } from "../game/storage";
import { PRESETS } from "../presets";
import { GearScene, type ViewMode } from "../render/scene";
import { MOTORS, RANKS, analyzeDesign, getMotor, type Design, type GearPlacement, type RankId } from "../sim";
import { renderStats, renderSummary } from "./hud";

type Tool = "add" | "select" | "delete";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export function startApp(): void {
  const canvas = $<HTMLCanvasElement>("view");
  const panel = $("panel");
  const bar = $("bar");
  const toastEl = $("toast");
  const scene = new GearScene(canvas);

  const store = new DesignStore(loadDesign() ?? structuredClone(PRESETS[0].design));

  let tool: Tool = "add";
  let viewMode: ViewMode = "design";
  let selectedId: string | null = null;
  const palette: { teeth: number; rank: RankId; layer: number } = { teeth: 16, rank: "wood", layer: 0 };

  const gearById = (id: string | null): GearPlacement | undefined =>
    id ? store.design.gears.find((g) => g.id === id) : undefined;
  const specOf = (g: GearPlacement): GearSpec => ({ x: g.x, y: g.y, layer: g.layer, teeth: g.teeth, rank: g.rank });

  // ---- トースト -----------------------------------------------------------
  let toastTimer = 0;
  function toast(text: string, kind: "ok" | "bad" | "" = "", holdMs = 1600): void {
    toastEl.textContent = text;
    toastEl.className = `show ${kind}`;
    clearTimeout(toastTimer);
    if (holdMs > 0) toastTimer = window.setTimeout(() => (toastEl.className = ""), holdMs);
  }
  const hideToast = () => { clearTimeout(toastTimer); toastEl.className = ""; };

  // ---- チップ -------------------------------------------------------------
  function chips<T extends string | number>(
    host: HTMLElement,
    items: Array<{ value: T; label: string; dot?: string }>,
    onPick: (v: T) => void,
  ): void {
    host.replaceChildren();
    for (const it of items) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "chip";
      b.dataset.value = String(it.value);
      if (it.dot) {
        const i = document.createElement("i");
        i.style.background = it.dot;
        b.appendChild(i);
      }
      b.appendChild(document.createTextNode(it.label));
      b.addEventListener("click", () => onPick(it.value));
      host.appendChild(b);
    }
  }
  const markOn = (host: HTMLElement, value: string | number) =>
    host.querySelectorAll<HTMLElement>(".chip").forEach((c) => c.classList.toggle("on", c.dataset.value === String(value)));

  chips($("teeth-chips"), TEETH_OPTIONS.map((n) => ({ value: n, label: `${n}歯` })), (v) => applyPalette({ teeth: v }));
  chips($("rank-chips"), RANKS.map((r) => ({ value: r.id, label: r.name, dot: r.color })), (v) => {
    applyPalette({ rank: v });
    const r = RANKS.find((x) => x.id === v)!;
    toast(`${r.name}: 効率 ${(r.efficiency * 100).toFixed(0)}% ・許容 ${r.maxTorque}Nm`, "", 1800);
  });
  chips($("layer-chips"), Array.from({ length: MAX_LAYERS }, (_, i) => ({ value: i, label: `層${i + 1}` })), (v) => applyPalette({ layer: v }));
  chips($("motor-chips"), MOTORS.map((m) => ({ value: m.id, label: m.name })), (v) => store.commit(setMotor(store.design, v)));

  function applyPalette(patch: Partial<typeof palette>): void {
    const g = tool === "select" ? gearById(selectedId) : undefined;
    if (g) {
      const spec = { ...specOf(g), ...patch };
      const res = validatePlacement(store.design, spec, g.id);
      if (!res.ok) {
        toast(res.reason, "bad");
        return;
      }
      Object.assign(palette, patch);
      store.commit(updateGear(store.design, g.id, patch));
    } else {
      Object.assign(palette, patch);
    }
    scene.setActiveLayer(palette.layer);
    syncUi();
  }

  // ---- 選択 ---------------------------------------------------------------
  function select(id: string | null): void {
    selectedId = id;
    scene.setSelected(id);
    const g = gearById(id);
    if (g) {
      palette.teeth = g.teeth;
      palette.rank = g.rank;
      palette.layer = g.layer;
      scene.setActiveLayer(g.layer);
    }
    syncUi();
  }

  // ---- 画面の同期 ---------------------------------------------------------
  const actions = $("actions");
  function buildActions(): void {
    actions.replaceChildren();
    const g = gearById(selectedId);
    if (!g || tool !== "select") {
      const hint = document.createElement("div");
      hint.className = "hint";
      hint.textContent =
        tool === "add" ? "盤面をタップ(ドラッグで位置合わせ)して歯車を置く"
        : tool === "select" ? "歯車をタップして選択 ・ドラッグで移動"
        : "削除する歯車をタップ";
      actions.appendChild(hint);
      return;
    }
    const d = store.design;
    const mk = (label: string, on: boolean, fn: () => void) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "chip" + (on ? " on" : "");
      b.textContent = label;
      b.addEventListener("click", fn);
      actions.appendChild(b);
    };
    mk("モーター取付", d.motorGearId === g.id, () => store.commit(setMotorGear(d, g.id)));
    mk("ドリル取付", d.drillGearId === g.id, () => store.commit(setDrillGear(d, g.id)));
    mk("削除", false, () => {
      store.commit(removeGear(d, g.id));
      select(null);
    });
  }

  function syncUi(): void {
    markOn($("teeth-chips"), palette.teeth);
    markOn($("rank-chips"), palette.rank);
    markOn($("layer-chips"), palette.layer);
    markOn($("motor-chips"), store.design.motorId);
    document.querySelectorAll<HTMLElement>("#tool-seg button").forEach((b) => b.classList.toggle("on", b.dataset.tool === tool));

    const observing = viewMode === "observe";
    const showPalette = !observing && (tool === "add" || (tool === "select" && !!gearById(selectedId)));
    $("subbar").hidden = observing;
    $("palette").hidden = !showPalette;
    $("tool-seg").hidden = observing;
    $("undo").hidden = observing;
    $("redo").hidden = observing;
    $("pause").hidden = !observing;
    $("view-toggle").textContent = observing ? "設計" : "観察";
    ($("undo") as HTMLButtonElement).disabled = !store.canUndo;
    ($("redo") as HTMLButtonElement).disabled = !store.canRedo;
    buildActions();
  }

  let saveTimer = 0;
  function render(reframe = false): void {
    const design = store.design;
    if (selectedId && !gearById(selectedId)) select(null);
    const analysis = analyzeDesign(design);
    scene.setDesign(design, analysis, { reframe });
    $("summary").innerHTML = renderSummary(design, analysis);
    $("stats").innerHTML = renderStats(design, analysis, getMotor(design.motorId)?.name ?? "-");
    syncUi();
    clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => saveDesign(design), 300);
  }
  store.subscribe(() => render());

  // ---- 盤面の操作 ---------------------------------------------------------
  const pointers = new Set<number>();
  type Drag =
    | { kind: "place"; cell: { x: number; y: number } | null; ok: boolean; meshWith: string[]; reason: string }
    | { kind: "move"; id: string; cell: { x: number; y: number } | null; ok: boolean; reason: string };
  let drag: Drag | null = null;

  function cancelDrag(): void {
    drag = null;
    scene.setGhost(null);
    hideToast();
  }

  function previewPlace(d: Extract<Drag, { kind: "place" }>, cell: { x: number; y: number } | null): void {
    d.cell = cell;
    if (!cell) { scene.setGhost(null); return; }
    const spec: GearSpec = { ...palette, x: cell.x, y: cell.y };
    const res = validatePlacement(store.design, spec);
    d.ok = res.ok;
    d.meshWith = res.ok ? res.meshWith : [];
    d.reason = res.ok ? "" : res.reason;
    scene.setGhost({ ...spec, ok: res.ok });
    toast(res.ok ? (res.meshWith.length ? `噛み合い: ${res.meshWith.join(", ")} ・離して置く` : "離して置く") : res.reason, res.ok ? "ok" : "bad", 0);
  }

  function previewMove(d: Extract<Drag, { kind: "move" }>, cell: { x: number; y: number } | null): void {
    const g = gearById(d.id);
    d.cell = cell;
    if (!g || !cell || (cell.x === g.x && cell.y === g.y)) {
      d.ok = false;
      d.reason = "";
      scene.setGhost(null);
      hideToast();
      return;
    }
    const spec: GearSpec = { ...specOf(g), x: cell.x, y: cell.y };
    const res = validatePlacement(store.design, spec, g.id);
    d.ok = res.ok;
    d.reason = res.ok ? "" : res.reason;
    scene.setGhost({ ...spec, ok: res.ok });
    toast(res.ok ? (res.meshWith.length ? `噛み合い: ${res.meshWith.join(", ")} ・離して移動` : "離して移動") : res.reason, res.ok ? "ok" : "bad", 0);
  }

  canvas.addEventListener("pointerdown", (e) => {
    pointers.add(e.pointerId);
    if (viewMode !== "design") return;
    if (pointers.size > 1) { cancelDrag(); return; } // 2本指はズーム/移動
    if (e.pointerType === "mouse" && e.button !== 0) return;

    if (tool === "add") {
      drag = { kind: "place", cell: null, ok: false, meshWith: [], reason: "" };
      previewPlace(drag, scene.pickCell(e.clientX, e.clientY, palette.layer));
    } else if (tool === "select") {
      const id = scene.pickGear(e.clientX, e.clientY);
      select(id);
      if (id) drag = { kind: "move", id, cell: null, ok: false, reason: "" };
      else hideToast();
    } else {
      const id = scene.pickGear(e.clientX, e.clientY);
      if (id) {
        store.commit(removeGear(store.design, id));
        toast(`${id} を削除しました`, "ok");
      }
    }
  });

  canvas.addEventListener("pointermove", (e) => {
    if (!drag || pointers.size !== 1) return;
    const cell = scene.pickCell(e.clientX, e.clientY, drag.kind === "place" ? palette.layer : gearById(drag.id)?.layer ?? palette.layer);
    if (drag.kind === "place") previewPlace(drag, cell);
    else previewMove(drag, cell);
  });

  const finish = (e: PointerEvent, cancelled: boolean): void => {
    pointers.delete(e.pointerId);
    const d = drag;
    if (!d) return;
    drag = null;
    scene.setGhost(null);
    if (cancelled || pointers.size > 0) { hideToast(); return; }

    if (d.kind === "place") {
      if (!d.cell) { hideToast(); return; }
      if (!d.ok) { toast(d.reason, "bad"); return; }
      const before = store.design;
      const res = addGear(before, { ...palette, x: d.cell.x, y: d.cell.y });
      store.commit(res.design);
      const notes: string[] = [];
      if (res.design.motorGearId !== before.motorGearId) notes.push("モーターを取り付けました");
      if (res.design.drillGearId !== before.drillGearId) notes.push("ドリルを取り付けました");
      toast(`${res.id} を置きました${notes.length ? " ・" + notes.join("・") : ""}`, "ok");
    } else if (d.cell && d.ok) {
      store.commit(updateGear(store.design, d.id, { x: d.cell.x, y: d.cell.y }));
      hideToast();
    } else if (d.cell && d.reason) {
      toast(d.reason, "bad");
    } else {
      hideToast();
    }
  };
  canvas.addEventListener("pointerup", (e) => finish(e, false));
  canvas.addEventListener("pointercancel", (e) => finish(e, true));
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());

  // ---- ボタン -------------------------------------------------------------
  document.querySelectorAll<HTMLElement>("#tool-seg button").forEach((b) =>
    b.addEventListener("click", () => {
      tool = b.dataset.tool as Tool;
      if (tool !== "select") { selectedId = null; scene.setSelected(null); }
      syncUi();
    }),
  );
  $("undo").addEventListener("click", () => store.undo());
  $("redo").addEventListener("click", () => store.redo());

  $("view-toggle").addEventListener("click", () => {
    viewMode = viewMode === "design" ? "observe" : "design";
    cancelDrag();
    scene.setViewMode(viewMode);
    syncUi();
    requestAnimationFrame(updateInsets);
  });
  $("pause").addEventListener("click", () => {
    scene.setPaused(!scene.isPaused());
    $("pause").textContent = scene.isPaused() ? "▶ 再開" : "⏸ 停止";
  });
  $("panel-toggle").addEventListener("click", () => {
    const open = panel.classList.toggle("open");
    $("panel-toggle").textContent = open ? "▲ 閉じる" : "▼ 詳細";
  });

  // テンプレート
  const sheet = $("sheet");
  const items = $("sheet-items");
  const templates: Array<{ name: string; description: string; design: () => Design }> = [
    ...PRESETS.map((p) => ({ name: p.name, description: p.description, design: () => structuredClone(p.design) })),
    { name: "空の盤面", description: "すべて消して最初から組む", design: () => emptyDesign(store.design.motorId) },
  ];
  for (const t of templates) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "item";
    b.innerHTML = `<b>${t.name}</b><span>${t.description}</span>`;
    b.addEventListener("click", () => {
      sheet.hidden = true;
      select(null);
      store.commit(t.design()); // 履歴に残るので「元に戻す」で戻せる
      scene.setViewMode("design");
      viewMode = "design";
      render(true);
      toast(`「${t.name}」を読み込みました ・元に戻せます`, "ok", 2200);
    });
    items.appendChild(b);
  }
  $("btn-templates").addEventListener("click", () => (sheet.hidden = false));
  $("sheet-close").addEventListener("click", () => (sheet.hidden = true));
  sheet.addEventListener("click", (e) => { if (e.target === sheet) sheet.hidden = true; });

  // パネル・バーに隠れる高さを3Dに伝える。
  // 設計モードでは、これまでに見た最大の高さで固定する (パレットの出入りで盤面が拡大縮小しないように)
  let maxTop = 0;
  let maxBottom = 0;
  function updateInsets(): void {
    const top = (panel.querySelector(".head") as HTMLElement).getBoundingClientRect().bottom + 8;
    const barTop = bar.getBoundingClientRect().top;
    const bottom = window.innerHeight - barTop;
    maxTop = Math.max(maxTop, top);
    maxBottom = Math.max(maxBottom, bottom);
    if (viewMode === "design") scene.setInsets(maxTop, maxBottom);
    else scene.setInsets(top, bottom);
    toastEl.style.bottom = `${bottom + 8}px`;
  }
  window.addEventListener("resize", () => { maxTop = 0; maxBottom = 0; updateInsets(); });
  new ResizeObserver(updateInsets).observe(panel);
  new ResizeObserver(updateInsets).observe(bar);

  scene.setActiveLayer(palette.layer);
  render(true);
  updateInsets();

  // 動作確認用 (URL に ?debug を付けたときだけ公開)
  if (location.search.includes("debug")) {
    (window as unknown as Record<string, unknown>).__gm = { scene, store, BOARD };
  }
}
