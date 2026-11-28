import { GearScene } from "./render/scene";
import { PRESETS } from "./presets";
import { analyzeDesign } from "./sim";
import { renderStats } from "./ui/hud";

const canvas = document.getElementById("view") as HTMLCanvasElement;
const stats = document.getElementById("stats") as HTMLElement;
const title = document.getElementById("preset-title") as HTMLElement;
const desc = document.getElementById("preset-desc") as HTMLElement;
const presetBar = document.getElementById("presets") as HTMLElement;
const pauseBtn = document.getElementById("pause") as HTMLButtonElement;
const panel = document.getElementById("panel") as HTMLElement;
const panelToggle = document.getElementById("panel-toggle") as HTMLButtonElement;

const scene = new GearScene(canvas);
const bar = document.getElementById("bar") as HTMLElement;

/** パネルと下部ボタンに隠れる高さを3Dに伝える */
function updateInsets(): void {
  const top = panel.getBoundingClientRect().bottom;
  const bottom = window.innerHeight - bar.getBoundingClientRect().top;
  scene.setInsets(top, bottom);
}
new ResizeObserver(updateInsets).observe(panel);
new ResizeObserver(updateInsets).observe(bar);

function select(index: number): void {
  const p = PRESETS[index];
  const analysis = analyzeDesign(p.design);
  scene.setDesign(p.design, analysis);
  title.textContent = p.name;
  desc.textContent = p.description;
  stats.innerHTML = renderStats(p.design, analysis);
  presetBar.querySelectorAll("button").forEach((b, i) => b.classList.toggle("active", i === index));
  updateInsets();
  try { localStorage.setItem("gm.preset", String(index)); } catch { /* 保存できない環境は無視 */ }
}

PRESETS.forEach((p, i) => {
  const b = document.createElement("button");
  b.textContent = p.name;
  b.addEventListener("click", () => select(i));
  presetBar.appendChild(b);
});

pauseBtn.addEventListener("click", () => {
  scene.setPaused(!scene.isPaused());
  pauseBtn.textContent = scene.isPaused() ? "▶ 再開" : "⏸ 停止";
});

panelToggle.addEventListener("click", () => {
  const collapsed = panel.classList.toggle("collapsed");
  panelToggle.textContent = collapsed ? "▼ 性能" : "▲ 閉じる";
});

let initial = 0;
try {
  const saved = Number(localStorage.getItem("gm.preset"));
  if (Number.isInteger(saved) && saved >= 0 && saved < PRESETS.length) initial = saved;
} catch { /* 無視 */ }
select(initial);
