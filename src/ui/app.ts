import { BOARD, MAX_LAYERS, TEETH_OPTIONS } from "../game/board";
import {
  DesignStore, addGear, emptyDesign, removeGear, setDrillGear, setMotor, setMotorGear,
  updateGear, validatePlacement, type GearSpec,
} from "../game/editor";
import {
  STATUS_LABEL, boardOf, cutPerRevOf, hasMotor, hasOre, hasRank, isBroken, netPerSecond, newGameState, oreById, repair,
  repairAll, repairAllCost, repairCost, sell, sellAll, sellAllValue, simulateOffline, tick, totalStored, unitPrice,
  type MineStatus, type OfflineReport,
} from "../game/economy";
import { SHOP_TABS, buy, canBuy, catalog, fitDesignToOwned, grantUsed, isOwned, itemById, type ShopCategory } from "../game/shop";
import { loadDesign, loadGame, saveDesign, saveGame } from "../game/storage";
import { STARTER_PRESET, TEMPLATES } from "../presets";
import { GearScene, type ViewMode } from "../render/scene";
import { MOTORS, ORES, RANKS, analyzeDesign, getMotor, getRank, type Design, type GearPlacement, type RankId } from "../sim";
import balance from "../data/balance.json";
import { Carousel } from "./carousel";
import { gearSvg } from "./gearIcon";
import { renderStats, renderSummary } from "./hud";

type Tool = "add" | "select" | "delete" | "drill";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const yen = (v: number) => `¥${Math.floor(v).toLocaleString("ja-JP")}`;
/** 単価: 小さい値は小数1桁まで出す (岩 ¥0.7 が ¥0 に見えないように) */
const yenUnit = (v: number) => (v < 10 ? `¥${v.toFixed(1)}` : `¥${Math.round(v)}`);
const num = (v: number, d = 1) => (Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(d));

export function startApp(): void {
  const canvas = $<HTMLCanvasElement>("view");
  const panel = $("panel");
  const bar = $("bar");
  const toastEl = $("toast");
  const scene = new GearScene(canvas);

  const store = new DesignStore(loadDesign() ?? structuredClone(STARTER_PRESET.design));
  const game = loadGame() ?? newGameState();
  grantUsed(game, store.design); // 古い保存データの設計が使えなくならないように
  scene.setBoard(boardOf(game.unlocks));

  /** 配置の検証。購入済みの素材か、いまの盤面に収まるかを見る */
  const validate = (spec: GearSpec, ignoreId?: string) => {
    if (!hasRank(game, spec.rank)) {
      const r = getRank(spec.rank);
      return { ok: false as const, reason: `${r.name}の歯車は未購入です (¥${r.price})` };
    }
    return validatePlacement(store.design, spec, ignoreId, boardOf(game.unlocks));
  };
  let analysis = analyzeDesign(store.design);
  let status: MineStatus = "stopped";

  let tool: Tool = "add";
  let viewMode: ViewMode = "design";
  let selectedId: string | null = null;
  const palette: { teeth: number; rank: RankId; layer: number } = { teeth: 16, rank: "wood", layer: 0 };

  const gearById = (id: string | null): GearPlacement | undefined =>
    id ? store.design.gears.find((g) => g.id === id) : undefined;
  const specOf = (g: GearPlacement): GearSpec => ({ x: g.x, y: g.y, layer: g.layer, teeth: g.teeth, rank: g.rank });

  // ---- トースト -----------------------------------------------------------
  let toastTimer = 0;
  function toast(text: string, kind: "ok" | "bad" | "warn" | "" = "", holdMs = 1600): void {
    toastEl.textContent = text;
    toastEl.className = `show ${kind}`;
    clearTimeout(toastTimer);
    if (holdMs > 0) toastTimer = window.setTimeout(() => (toastEl.className = ""), holdMs);
  }
  const hideToast = () => { clearTimeout(toastTimer); toastEl.className = ""; };

  // ---- 歯車の素材・種類 (横スライド) ---------------------------------------
  const rankHtml = (r: (typeof RANKS)[number]) =>
    `<span class="l1"><i class="sw" style="background:${r.color}"></i><b>${r.name}</b></span><em>${
      hasRank(game, r.id) ? `${(r.efficiency * 100).toFixed(0)}%・${r.maxTorque}Nm` : `🔒 ¥${r.price.toLocaleString("ja-JP")}`
    }</em>`;
  const gearHtml = (n: number, color: string) =>
    `<span class="gi">${gearSvg(n, color)}</span><span class="gl">${n}歯</span>`;

  const rankCar = new Carousel<RankId>(
    $("rank-car"), RANKS.map((r) => ({ value: r.id, html: rankHtml(r) })), palette.rank, (v) => applyPalette({ rank: v }), "start",
  );
  const gearCar = new Carousel<number>(
    $("gear-car"), TEETH_OPTIONS.map((n) => ({ value: n, html: gearHtml(n, getRank(palette.rank).color) })), palette.teeth,
    (v) => applyPalette({ teeth: v }),
  );
  let iconRank: RankId = palette.rank;
  const refreshRankCards = (): void => {
    rankCar.refresh((v) => rankHtml(RANKS.find((r) => r.id === v)!));
    rankCar.markLocked((v) => !hasRank(game, v));
  };
  refreshRankCards();

  $("layer-btn").addEventListener("click", () => applyPalette({ layer: (palette.layer + 1) % MAX_LAYERS }));

  function applyPalette(patch: Partial<typeof palette>): void {
    const g = tool === "select" ? gearById(selectedId) : undefined;
    if (g) {
      const spec = { ...specOf(g), ...patch };
      if (spec.teeth === g.teeth && spec.rank === g.rank && spec.layer === g.layer) { Object.assign(palette, patch); syncUi(); return; }
      const res = validate(spec, g.id);
      if (!res.ok) {
        toast(res.reason, "bad");
        if (patch.rank) palette.rank = g.rank;
        syncUi(); // カードを元の位置へ戻す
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

  chipsFor($("motor-chips"), MOTORS.map((m) => ({ value: m.id, label: m.name })), (v) => {
    if (!hasMotor(game, v)) { openShop("motor"); return; }
    store.commit(setMotor(store.design, v));
  });
  function refreshMotorChips(): void {
    document.querySelectorAll<HTMLElement>("#motor-chips .chip").forEach((c) => {
      const m = MOTORS.find((x) => x.id === c.dataset.value)!;
      const owned = hasMotor(game, m.id);
      c.textContent = owned ? m.name : `${m.name} 🔒`;
      c.classList.toggle("locked", !owned);
    });
  }

  function chipsFor(host: HTMLElement, items: Array<{ value: string; label: string }>, onPick: (v: string) => void): void {
    for (const it of items) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "chip";
      b.dataset.value = it.value;
      b.textContent = it.label;
      b.addEventListener("click", () => onPick(it.value));
      host.appendChild(b);
    }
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
  let actionRepairCost = -1;
  let repairChip: HTMLButtonElement | null = null;

  function buildActions(): void {
    actions.replaceChildren();
    repairChip = null;
    const g = gearById(selectedId);
    if ((tool === "add" || tool === "drill") && !hasRank(game, palette.rank)) {
      const r = getRank(palette.rank);
      const row = document.createElement("div");
      row.className = "buyrow";
      row.innerHTML = `<div class="hint">${r.name}の歯車は未購入です</div>`;
      const b = document.createElement("button");
      b.type = "button";
      b.className = "chip";
      b.textContent = `購入 ¥${r.price.toLocaleString("ja-JP")}`;
      b.addEventListener("click", () => {
        const res = buy(game, `rank:${r.id}`);
        if (res.ok) { toast(`${r.name}の歯車を購入しました`, "ok"); afterPurchase(`rank:${r.id}`); }
        else toast(res.reason, "bad");
      });
      row.appendChild(b);
      actions.appendChild(row);
      return;
    }
    if (!g || tool !== "select") {
      const hint = document.createElement("div");
      hint.className = "hint";
      hint.textContent =
        tool === "add" ? "盤面をタップ(ドラッグで位置合わせ)して歯車を置く"
        : tool === "select" ? "歯車をタップして選択 ・ドラッグで移動"
        : tool === "drill" ? "ドリルにする歯車をタップ ・空きマスなら新しく置く"
        : "削除する歯車をタップ";
      actions.appendChild(hint);
      return;
    }
    const d = store.design;
    const mk = (label: string, on: boolean, fn: () => void): HTMLButtonElement => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "chip" + (on ? " on" : "");
      b.textContent = label;
      b.addEventListener("click", fn);
      actions.appendChild(b);
      return b;
    };
    mk("モーター", d.motorGearId === g.id, () => store.commit(setMotorGear(d, g.id)));
    mk("ドリル", d.drillGearId === g.id, () => store.commit(setDrillGear(d, g.id)));
    const cost = repairCost(game, g);
    actionRepairCost = cost;
    if (cost > 0) {
      repairChip = mk(`修理 ${yen(cost)}`, false, () => {
        if (repair(game, g)) { toast(`${g.id} を修理しました`, "ok"); render(); } else toast("お金が足りません", "bad");
      });
    }
    mk("削除", false, () => { store.commit(removeGear(d, g.id)); select(null); });
  }

  function syncUi(): void {
    // 先に表示/非表示を確定する (非表示のままだとスクロール位置を合わせられず、再表示で位置が狂う)
    const observing = viewMode === "observe";
    $("designbar").hidden = observing;
    $("minebar").hidden = !observing;
    const showPalette = tool === "add" || tool === "drill" || (tool === "select" && !!gearById(selectedId));
    $("palette").hidden = !showPalette;

    if (iconRank !== palette.rank) {
      iconRank = palette.rank;
      const color = getRank(palette.rank).color;
      gearCar.refresh((n) => gearHtml(n, color));
    }
    rankCar.setValue(palette.rank);
    gearCar.setValue(palette.teeth);
    $("layer-btn").innerHTML = `<b>層${palette.layer + 1}</b><em>切替</em>`;
    document.querySelectorAll<HTMLElement>("#motor-chips .chip").forEach((c) => c.classList.toggle("on", c.dataset.value === store.design.motorId));
    document.querySelectorAll<HTMLElement>("#tool-seg button").forEach((b) => b.classList.toggle("on", b.dataset.tool === tool));

    ($("undo") as HTMLButtonElement).disabled = !store.canUndo;
    ($("redo") as HTMLButtonElement).disabled = !store.canRedo;
    buildActions();
  }

  // ---- 描画・保存 ---------------------------------------------------------
  const brokenIds = () => new Set(store.design.gears.filter((g) => isBroken(game, g.id)).map((g) => g.id));
  let brokenKey = "";
  let saveTimer = 0;

  function render(reframe = false): void {
    const design = store.design;
    if (selectedId && !gearById(selectedId)) select(null);
    analysis = analyzeDesign(design);
    const broken = brokenIds();
    brokenKey = [...broken].sort().join(",");
    scene.setDesign(design, analysis, { reframe, broken });
    $("summary").innerHTML = renderSummary(design, analysis);
    $("stats").innerHTML = renderStats(design, analysis, getMotor(design.motorId)?.name ?? "-", cutPerRevOf(game.unlocks));
    syncUi();
    updateUi();
    clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => saveDesign(design), 300);
  }
  store.subscribe(() => render());

  // ---- 盤面の操作 ---------------------------------------------------------
  const pointers = new Set<number>();
  type Drag =
    | { kind: "place"; cell: { x: number; y: number } | null; ok: boolean; reason: string }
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
    const res = validate(spec);
    d.ok = res.ok;
    d.reason = res.ok ? "" : res.reason;
    scene.setGhost({ ...spec, ok: res.ok });
    const verb = tool === "drill" ? "離してドリルを置く" : "離して置く";
    toast(res.ok ? (res.meshWith.length ? `噛み合い: ${res.meshWith.join(", ")} ・${verb}` : verb) : res.reason, res.ok ? "ok" : "bad", 0);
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
    const res = validate(spec, g.id);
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
      drag = { kind: "place", cell: null, ok: false, reason: "" };
      previewPlace(drag, scene.pickCell(e.clientX, e.clientY, palette.layer));
    } else if (tool === "drill") {
      const id = scene.pickGear(e.clientX, e.clientY);
      if (id) {
        store.commit(setDrillGear(store.design, id));
        toast(`${id} をドリルにしました`, "ok");
      } else {
        drag = { kind: "place", cell: null, ok: false, reason: "" };
        previewPlace(drag, scene.pickCell(e.clientX, e.clientY, palette.layer));
      }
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
    const layer = drag.kind === "place" ? palette.layer : gearById(drag.id)?.layer ?? palette.layer;
    const cell = scene.pickCell(e.clientX, e.clientY, layer);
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
      const next = tool === "drill" ? setDrillGear(res.design, res.id) : res.design;
      store.commit(next);
      const notes: string[] = [];
      if (next.motorGearId !== before.motorGearId) notes.push("モーターを取り付けました");
      if (next.drillGearId !== before.drillGearId) notes.push("ドリルを取り付けました");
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

  // ---- 設計画面のボタン ---------------------------------------------------
  document.querySelectorAll<HTMLElement>("#tool-seg button").forEach((b) =>
    b.addEventListener("click", () => {
      tool = b.dataset.tool as Tool;
      if (tool !== "select") { selectedId = null; scene.setSelected(null); }
      hideToast();
      syncUi();
    }),
  );
  $("undo").addEventListener("click", () => store.undo());
  $("redo").addEventListener("click", () => store.redo());

  function setView(mode: ViewMode): void {
    viewMode = mode;
    cancelDrag();
    scene.setViewMode(mode);
    syncUi();
    updateUi();
    requestAnimationFrame(updateInsets);
  }
  $("to-mine").addEventListener("click", () => setView("observe"));
  $("to-design").addEventListener("click", () => setView("design"));

  $("panel-toggle").addEventListener("click", () => {
    const open = panel.classList.toggle("open");
    $("panel-toggle").textContent = open ? "▲ 閉じる" : "▼ 詳細";
    updateUi();
  });

  // テンプレート
  const sheet = $("sheet");
  const items = $("sheet-items");
  const templates: Array<{ name: string; description: string; design: () => Design }> = [
    ...TEMPLATES.map((p) => ({ name: p.name, description: p.description, design: () => structuredClone(p.design) })),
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
      // 未購入の素材・動力源は、持っている中で最良のものに置き換える
      const fitted = fitDesignToOwned(t.design(), game);
      store.commit(fitted.design); // 履歴に残るので「元に戻す」で戻せる
      setView("design");
      render(true);
      const note = fitted.replaced.length ? ` (未購入のため ${fitted.replaced.join("、")} に置換)` : "";
      toast(`「${t.name}」を読み込みました${note}`, fitted.replaced.length ? "warn" : "ok", 3200);
    });
    items.appendChild(b);
  }
  $("btn-templates").addEventListener("click", () => (sheet.hidden = false));
  $("sheet-close").addEventListener("click", () => (sheet.hidden = true));
  sheet.addEventListener("click", (e) => { if (e.target === sheet) sheet.hidden = true; });

  // ---- 採掘画面 -----------------------------------------------------------
  const targetHost = $("target");
  const targetBtns = new Map<string, HTMLButtonElement>();
  for (const ore of ORES) {
    const b = document.createElement("button");
    b.type = "button";
    b.innerHTML = `<b><i style="background:${ore.color}"></i><span>${ore.name}</span></b><em></em>`;
    b.addEventListener("click", () => {
      if (!hasOre(game, ore.id)) { openShop("mine"); return; }
      game.targetOre = ore.id;
      updateUi();
    });
    targetHost.appendChild(b);
    targetBtns.set(ore.id, b);
  }
  const stockHost = $("stock");
  const stockRows = new Map<string, { n: HTMLElement; pr: HTMLElement; btn: HTMLButtonElement }>();
  for (const ore of ORES) {
    const row = document.createElement("div");
    row.className = "stock-row";
    row.innerHTML = `<i style="background:${ore.color}"></i><span>${ore.name}</span><span class="n"></span><span class="pr"></span>`;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = "売る";
    btn.addEventListener("click", () => {
      const rev = sell(game, ore.id);
      if (rev > 0) toast(`${ore.name}を売却 +${yen(rev)}`, "ok");
      updateUi();
    });
    row.appendChild(btn);
    stockHost.appendChild(row);
    stockRows.set(ore.id, { n: row.querySelector(".n")!, pr: row.querySelector(".pr")!, btn });
  }
  $("run").addEventListener("click", () => { game.running = !game.running; updateUi(); });
  $("sell-all").addEventListener("click", () => {
    const rev = sellAll(game);
    if (rev > 0) toast(`すべて売却 +${yen(rev)}`, "ok");
    updateUi();
  });
  $("repair-all").addEventListener("click", () => {
    const cost = repairAllCost(game, store.design);
    const n = repairAll(game, store.design);
    if (n > 0) toast(`${n}個の歯車を修理しました (-${yen(cost)})`, "ok");
    else toast("お金が足りません", "bad");
    render();
  });

  const STATUS_CLASS: Record<MineStatus, string> = {
    running: "ok", stopped: "", stalled: "bad", full: "warn", broken: "bad", nofunds: "bad", error: "bad",
  };

  let lastGstates = "";

  /** 数字まわりの表示を更新する (約4回/秒)。DOM の作り直しはしない */
  function updateUi(): void {
    const design = store.design;
    $("money").textContent = yen(game.money);
    const st = $("status");
    st.textContent = STATUS_LABEL[status];
    st.className = `badge ${STATUS_CLASS[status]}`;
    const net = status === "running" ? netPerSecond(game, design, analysis, game.targetOre) : null;
    $("rate").textContent = net === null ? "" : `${oreById(game.targetOre).name} ${net >= 0 ? "+" : ""}${num(net, 2)}/秒`;

    if (panel.classList.contains("open")) {
      const html = design.gears
        .map((g) => {
          const s = analysis.gears.get(g.id);
          const load = s?.powered ? s.load : 0;
          const wear = game.wear[g.id] ?? 0;
          const cls = load > 1 ? "bad" : load > 0.7 ? "warn" : "";
          return (
            `<div class="gstate"><span>${g.id}</span><span>${getRank(g.rank).name}</span>` +
            `<div class="bar ${cls}"><i style="width:${Math.min(100, load * 100).toFixed(0)}%"></i></div>` +
            `<span style="color:${wear >= 1 ? "var(--bad)" : wear > 0.5 ? "var(--warn)" : "var(--muted)"}">${wear >= 1 ? "故障" : `摩耗${(wear * 100).toFixed(0)}%`}</span></div>`
          );
        })
        .join("");
      if (html !== lastGstates) {
        lastGstates = html;
        $("gstates").innerHTML = html;
      }
    }

    if (viewMode === "observe") {
      const run = $("run");
      run.textContent = game.running ? "⏸ 停止" : "▶ 稼働";
      run.classList.toggle("off", !game.running);

      for (const ore of ORES) {
        const b = targetBtns.get(ore.id)!;
        const owned = hasOre(game, ore.id);
        const n = owned ? netPerSecond(game, design, analysis, ore.id) : null;
        const cls = !owned ? "" : n === null ? "bad" : n >= 0 ? "ok" : "bad";
        b.classList.toggle("on", game.targetOre === ore.id);
        b.classList.toggle("locked", !owned);
        const em = b.querySelector("em")!;
        em.className = cls;
        const price = (balance.oreUnlock as Record<string, number>)[ore.id] ?? 0;
        em.textContent = !owned ? `🔒 ¥${price.toLocaleString("ja-JP")}` : n === null ? "失速" : `${n >= 0 ? "+" : ""}${num(n, 2)}`;
      }

      for (const ore of ORES) {
        const r = stockRows.get(ore.id)!;
        const have = Math.floor(game.inventory[ore.id] ?? 0);
        const t = game.trend[ore.id];
        r.n.textContent = String(have);
        r.pr.innerHTML = `${yenUnit(unitPrice(game, ore.id))}<span class="${t > 0.005 ? "up" : t < -0.005 ? "down" : ""}"> ${t > 0.005 ? "▲" : t < -0.005 ? "▼" : "─"}</span>`;
        r.btn.disabled = have <= 0;
      }
      const stored = totalStored(game);
      $("cap-text").textContent = `${Math.floor(stored)} / ${game.capacity}`;
      ($("cap-bar") as HTMLElement).style.width = `${Math.min(100, (stored / game.capacity) * 100)}%`;
      const all = sellAllValue(game);
      const sellBtn = $("sell-all") as HTMLButtonElement;
      sellBtn.textContent = all > 0 ? `すべて売却 ${yen(all)}` : "すべて売却";
      sellBtn.disabled = all <= 0;
      const rc = repairAllCost(game, design);
      const rb = $("repair-all") as HTMLButtonElement;
      rb.textContent = rc > 0 ? `修理 ${yen(rc)}` : "修理";
      rb.disabled = rc <= 0;
    }

    if (!shopEl.hidden) updateShopButtons();

    // 選択中の歯車の修理費が変わったら操作行を作り直す
    const g = gearById(selectedId);
    if (g && tool === "select") {
      const c = repairCost(game, g);
      if (c !== actionRepairCost) {
        if (repairChip && c > 0) { repairChip.textContent = `修理 ${yen(c)}`; actionRepairCost = c; }
        else buildActions(); // 修理が要る/要らないが切り替わったときだけ作り直す
      }
    }
  }

  // ---- 購入 ---------------------------------------------------------------
  const shopEl = $("shop");
  let shopTab: ShopCategory = "gear";
  const tabsHost = $("shop-tabs");
  for (const t of SHOP_TABS) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip";
    b.dataset.tab = t.id;
    b.textContent = t.label;
    b.addEventListener("click", () => { shopTab = t.id; setShopMsg("", ""); renderShop(); });
    tabsHost.appendChild(b);
  }

  function setShopMsg(text: string, kind: "ok" | "bad" | ""): void {
    const el = $("shop-msg");
    el.textContent = text;
    el.className = kind;
  }

  function renderShop(): void {
    tabsHost.querySelectorAll<HTMLElement>(".chip").forEach((c) => c.classList.toggle("on", c.dataset.tab === shopTab));
    const list = $("shop-list");
    list.replaceChildren();
    for (const item of catalog().filter((i) => i.category === shopTab)) {
      const row = document.createElement("div");
      row.className = "shop-item";
      row.innerHTML = `<div class="si"><b>${item.name}</b><span class="desc">${item.description}</span></div>`;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "buy";
      btn.dataset.id = item.id;
      btn.addEventListener("click", () => {
        const res = buy(game, item.id);
        if (res.ok) {
          setShopMsg(`「${item.name}」を購入しました`, "ok");
          afterPurchase(item.id);
        } else {
          const short = item.price - game.money;
          setShopMsg(res.reason + (res.reason === "お金が足りません" ? ` (あと ¥${Math.ceil(short).toLocaleString("ja-JP")})` : ""), "bad");
        }
      });
      row.appendChild(btn);
      list.appendChild(row);
    }
    updateShopButtons();
  }

  /** 所持金に合わせて、購入ボタンの表示だけ更新する (ボタンは作り直さない) */
  function updateShopButtons(): void {
    $("shop-money").textContent = yen(game.money);
    document.querySelectorAll<HTMLButtonElement>("#shop-list .buy").forEach((btn) => {
      const item = itemById(btn.dataset.id!)!;
      const owned = isOwned(game, item);
      btn.closest(".shop-item")!.classList.toggle("owned", owned);
      btn.disabled = owned;
      btn.classList.toggle("can", !owned && canBuy(game, item).ok);
      const text = owned ? "所持" : `¥${item.price.toLocaleString("ja-JP")}`;
      if (btn.textContent !== text) btn.textContent = text;
    });
  }

  function openShop(tab?: ShopCategory): void {
    if (tab) shopTab = tab;
    setShopMsg("", "");
    shopEl.hidden = false;
    renderShop();
  }
  $("open-shop").addEventListener("click", () => openShop());
  $("shop-close").addEventListener("click", () => (shopEl.hidden = true));
  shopEl.addEventListener("click", (e) => { if (e.target === shopEl) shopEl.hidden = true; });

  /** 購入後に、画面の各部を新しい状態に合わせる */
  function afterPurchase(itemId: string): void {
    const kind = itemId.split(":")[0];
    refreshRankCards();
    refreshMotorChips();
    if (kind === "board") scene.setBoard(boardOf(game.unlocks));
    persist();
    syncUi();
    render();
    renderShop();
  }

  // ---- おかえり (放置収益) -----------------------------------------------
  const infoEl = $("info");
  $("info-close").addEventListener("click", () => (infoEl.hidden = true));
  const fmtDuration = (sec: number): string => {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    return h > 0 ? `${h}時間${m}分` : `${Math.max(1, m)}分`;
  };
  const STOP_TEXT: Record<NonNullable<OfflineReport["stoppedBy"]>, string> = {
    full: "倉庫が満杯になって停止しました。鉱石を売却しましょう。",
    broken: "歯車が故障して停止しました。修理が必要です。",
    nofunds: "動力費が足りなくなって停止しました。",
    stalled: "トルクが足りず失速していました。歯車比を見直しましょう。",
    error: "設計エラーのため動いていませんでした。",
    stopped: "停止中でした。",
  };

  /** 画面を離れていた間の採掘を反映し、結果を知らせる */
  function catchUp(): void {
    const away = (Date.now() - game.savedAt) / 1000;
    if (away < balance.offline.minSeconds) return;
    const rep = simulateOffline(game, store.design, analysis, away);
    persist();
    const ore = oreById(rep.oreId);
    const lines = [`<p>離れていた時間: <b>${fmtDuration(Math.min(away, balance.offline.maxHours * 3600))}</b>${away > balance.offline.maxHours * 3600 ? " (上限)" : ""}</p>`];
    if (rep.mined >= 1) lines.push(`<p>${ore.name} を <b>${Math.floor(rep.mined)}個</b> 掘りました (価値 約 ${yen(rep.mined * unitPrice(game, rep.oreId))})</p>`);
    else lines.push(`<p>採掘はできませんでした。</p>`);
    if (rep.cost >= 1) lines.push(`<p>動力費: -${yen(rep.cost)}</p>`);
    if (rep.stoppedBy) lines.push(`<p style="color:var(--warn)">${STOP_TEXT[rep.stoppedBy]}</p>`);
    lines.push(`<p style="color:var(--muted);font-size:12px">離席中の採掘は稼働の ${Math.round(balance.offline.efficiency * 100)}% で計算されます。</p>`);
    $("info-title").textContent = "おかえりなさい";
    $("info-body").innerHTML = lines.join("");
    infoEl.hidden = false;
    render();
  }

  // ---- ゲームの時間経過 ---------------------------------------------------
  function onStatusChange(next: MineStatus, prev: MineStatus): void {
    if (prev !== "running") return;
    if (next === "broken") toast("歯車が故障しました。修理してください", "bad", 2600);
    else if (next === "full") toast("倉庫が満杯です。鉱石を売りましょう", "warn", 2600);
    else if (next === "stalled") toast("失速: トルクが足りません。歯車比を見直しましょう", "warn", 2600);
    else if (next === "nofunds") toast("動力費が足りません。停止しました", "bad", 2600);
  }

  /** 進行状況を保存する (放置収益のため、保存時刻も更新) */
  function persist(): void {
    game.savedAt = Date.now();
    saveGame(game);
  }

  let last = performance.now();
  let uiAcc = 0;
  let saveAcc = 0;
  function frame(now: number): void {
    const dt = Math.min(1, (now - last) / 1000);
    last = now;
    const res = tick(game, store.design, analysis, dt);
    if (res.status !== status) {
      const prev = status;
      status = res.status;
      onStatusChange(status, prev);
      updateUi();
    }
    scene.setMachine({
      spin: status === "running",
      mining: status === "running",
      stalled: status === "stalled",
      oreColor: parseInt(oreById(game.targetOre).color.slice(1), 16),
    });
    // 故障した歯車が増減したら、見た目を作り直す
    const key = [...brokenIds()].sort().join(",");
    if (key !== brokenKey) render();

    uiAcc += dt;
    if (uiAcc >= 0.25) { uiAcc = 0; updateUi(); }
    saveAcc += dt;
    if (saveAcc >= 3) { saveAcc = 0; persist(); }
    requestAnimationFrame(frame);
  }
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) { persist(); saveDesign(store.design); }
    else { last = performance.now(); catchUp(); }
  });

  // パネル・バーに隠れる高さを3Dに伝える。
  // 設計画面では、これまでに見た最大の高さで固定する (パレットの出入りで盤面が拡大縮小しないように)
  let maxTop = 0;
  let maxBottom = 0;
  function updateInsets(): void {
    // 詳細パネルは盤面に重ねて開くので、常時見えている要約の下端までを避ける
    const top = $("summary").getBoundingClientRect().bottom + 14;
    const barTop = bar.getBoundingClientRect().top;
    const bottom = window.innerHeight - barTop;
    if (viewMode === "design") {
      maxTop = Math.max(maxTop, top);
      maxBottom = Math.max(maxBottom, bottom);
      scene.setInsets(maxTop, maxBottom);
    } else {
      scene.setInsets(top, bottom);
    }
    toastEl.style.bottom = `${bottom + 8}px`;
  }
  window.addEventListener("resize", () => { maxTop = 0; maxBottom = 0; updateInsets(); });
  new ResizeObserver(updateInsets).observe(panel);
  new ResizeObserver(updateInsets).observe(bar);

  scene.setActiveLayer(palette.layer);
  refreshMotorChips();
  render(true);
  updateInsets();
  catchUp(); // 前回の終了から今までの放置収益
  requestAnimationFrame(frame);

  // 動作確認用 (URL に ?debug を付けたときだけ公開)
  if (location.search.includes("debug")) {
    (window as unknown as Record<string, unknown>).__gm = { scene, store, game, BOARD, rankCar, gearCar, getStatus: () => status, openShop, catchUp };
  }
}
