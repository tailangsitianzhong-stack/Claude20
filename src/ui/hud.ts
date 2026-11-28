import {
  ORES,
  evaluateMining,
  getRank,
  recommendedTorque,
  type Analysis,
  type Design,
} from "../sim";

const fmt = (v: number, d = 1) => (v >= 100 ? v.toFixed(0) : v.toFixed(d));

/** パネル上部の1行要約。いつも見える部分 */
export function renderSummary(design: Design, a: Analysis): string {
  if (design.gears.length === 0) {
    return `<span class="u">盤面をタップして歯車を置いてください</span>`;
  }
  if (a.errors.length) {
    return `<span class="bad">⚠ ${a.errors[0].message}</span>`;
  }
  const d = a.drill;
  if (!d) return `<span class="u">ドリルを設定してください</span>`;
  const pills = ORES.map((ore) => {
    const m = evaluateMining(d, ore);
    return `<span class="pill ${m.canCut ? "ok" : "no"}"><i style="background:${ore.color}"></i>${ore.name.slice(0, 1)}${m.canCut ? "○" : "✕"}</span>`;
  }).join("");
  return (
    `<span><b>${fmt(d.rpm)}</b><span class="u">rpm</span></span>` +
    `<span><b>${fmt(d.torque)}</b><span class="u">Nm</span></span>` +
    pills
  );
}

/** 詳細パネルの中身 */
export function renderStats(design: Design, a: Analysis, motorName: string, cutPerRev: number): string {
  const parts: string[] = [];

  if (a.errors.length) {
    parts.push(`<ul class="errors">${a.errors.map((e) => `<li>⚠ ${e.message}</li>`).join("")}</ul>`);
  }

  if (a.motor) {
    parts.push(
      `<div class="row"><span>動力</span><b>${motorName}</b><em>${fmt(a.motor.rpm, 0)} rpm / ${fmt(a.motor.torque)} Nm</em></div>`,
    );
  }

  if (a.drill) {
    const d = a.drill;
    parts.push(
      `<div class="row"><span>減速比</span><b>${d.reduction >= 1 ? `1 : ${fmt(d.reduction)}` : `${fmt(1 / d.reduction)} : 1`}</b>` +
        `<em>効率 ${(d.efficiency * 100).toFixed(0)}%</em></div>`,
      `<div class="row"><span>ドリル</span><b>${fmt(d.rpm)} rpm</b><em>${fmt(d.torque)} Nm</em></div>`,
    );

    const rows = ORES.map((ore) => {
      const m = evaluateMining(d, ore, cutPerRev);
      const best = recommendedTorque(ore);
      if (!m.canCut) {
        return `<div class="ore bad"><i style="background:${ore.color}"></i><span>${ore.name}</span><b>失速</b><em>必要 ${fmt(ore.hardness, 0)}Nm 以上</em></div>`;
      }
      const hint = d.torque < best * 0.8 ? " ・力不足" : d.torque > best * 1.6 ? " ・回転不足" : " ・最適付近";
      return (
        `<div class="ore ok"><i style="background:${ore.color}"></i><span>${ore.name}</span>` +
        `<b>${fmt(m.ratePerSec, 2)}/秒</b><em>${fmt(m.incomePerSec, 2)}円/秒${hint}</em></div>`
      );
    });
    parts.push(`<div class="ores">${rows.join("")}</div>`);
  }

  const overloaded = design.gears.filter((g) => a.gears.get(g.id)?.overloaded);
  if (overloaded.length) {
    parts.push(
      `<ul class="warns">${overloaded
        .map((g) => {
          const st = a.gears.get(g.id)!;
          const rank = getRank(g.rank);
          return `<li>🔥 ${g.id} (${rank.name}) 負荷 ${(st.load * 100).toFixed(0)}% — 許容 ${rank.maxTorque}Nm 超過</li>`;
        })
        .join("")}</ul>`,
    );
  }

  return parts.join("");
}
