import {
  MOTORS,
  ORES,
  evaluateMining,
  getRank,
  recommendedTorque,
  type Analysis,
  type Design,
} from "../sim";

const fmt = (v: number, d = 1) =>
  v >= 100 ? v.toFixed(0) : v.toFixed(d);

/** 性能パネルの中身を作る (HTML 文字列) */
export function renderStats(design: Design, a: Analysis): string {
  const motor = MOTORS.find((m) => m.id === design.motorId);
  const parts: string[] = [];

  if (a.errors.length) {
    parts.push(
      `<ul class="errors">${a.errors.map((e) => `<li>⚠ ${e.message}</li>`).join("")}</ul>`,
    );
  }

  if (motor && a.motor) {
    parts.push(
      `<div class="row"><span>動力</span><b>${motor.name}</b><em>${fmt(a.motor.rpm, 0)} rpm / ${fmt(a.motor.torque)} Nm</em></div>`,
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
      const m = evaluateMining(d, ore);
      const need = recommendedTorque(ore);
      if (!m.canCut) {
        return `<div class="ore bad"><i style="background:${ore.color}"></i><span>${ore.name}</span><b>失速</b><em>必要 ${fmt(ore.hardness, 0)}Nm</em></div>`;
      }
      return (
        `<div class="ore ok"><i style="background:${ore.color}"></i><span>${ore.name}</span>` +
        `<b>${fmt(m.ratePerSec, 2)}/秒</b><em>${fmt(m.incomePerSec, 2)}円/秒` +
        `${m.margin < Math.sqrt(3) * 0.8 ? " ・力不足" : m.margin > need / ore.hardness * 1.6 ? " ・回転不足" : ""}</em></div>`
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
          return `<li>🔥 ${g.id} (${getRank(g.rank).name}) 負荷 ${(st.load * 100).toFixed(0)}% — 許容 ${getRank(g.rank).maxTorque}Nm 超過</li>`;
        })
        .join("")}</ul>`,
    );
  }

  return parts.join("");
}
