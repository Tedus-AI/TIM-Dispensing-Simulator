// The automatic optimisation dialog.
import { limited, missedHigh, missedLow } from '../goals.js';
import { MATERIALS } from '../materials.js';
import { autoRanges, currentPathLength, CYCLE_REFERENCE, DIRECTION_LABEL, estimateSeconds, gapSpan, judge, levelOf, needleLabel, nozzleMode, optimizeSettings, planSearch, rejudge, ropeHeight, screeningDoses, SEARCH_LEVELS, SEARCH_PATTERNS, searchSpace, STANDOFF_MAX, STANDOFF_STEP, standoffMode, TYPE_LABEL, VARS_DEFAULT } from '../optimize.js';
import { plateOf } from '../overflow.js';
import { ICONS, PATTERN_NAMES } from '../ui/template.js';
import { GOAL_TEXT, goalsText, hotLabel, missedAll, missedAmount, OVERFLOW_TEXT, PLATE_NAMES, pressTimeText, slowLabel, thicknessText, verdictGlossaryHtml, VERDICTS } from '../ui/verdicts.js';
import { $, esc, fmt, tip, toast } from './dom.js';
import { readJson, store } from './storage.js';
import { knobChoices, knobFor, motionOf, persistDose, renderDose, requiredMl } from './dose.js';
import { bindGoals, goalControls, renderLater } from './goals.js';
import { markPressStale } from './press.js';
import { beadTipText, renderResults, stackText } from './results.js';
import { describe, pathSettings, tryRecompute } from './run.js';
import { addScenario, METRIC_KEYS } from './scenarios.js';
import { AIR_MODE_SHORT, S } from './state.js';
import { mmText, pctText, setTolerance, spreadText, tolDose, toleranceFields, tolGap } from './tolerance.js';
import { compute, createPool, POOL_SIZE } from './worker.js';

// The search may switch path types, so it always gets the heat-source path settings.
const searchConfig = () => ({ ...S.config, pathSettings: pathSettings() });
const clockText = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
function durationText(s) {
  if (!Number.isFinite(s)) return '—';
  if (s < 90) return `約 ${Math.max(5, Math.round(s / 5) * 5)} 秒`;
  if (s < 3600) return `約 ${(s / 60).toFixed(s < 600 ? 1 : 0)} 分`;
  return `約 ${(s / 3600).toFixed(1)} 小時`;
}
// Duration estimate: one timed dose tuning and two squeezes (1.0 and 0.5 mm) for the current settings at the
// upper screening dose (where most evaluations happen; squeezing more glue takes longer), run in the
// background when the dialog opens, then scaled by each level's plan and the worker count.
function calibrationKey() {
  return JSON.stringify([searchConfig(), S.heat, knobFor(), S.goals, tolDose(), tolGap(), S.optOptions.dose]);
}
function requestCalibration() {
  const key = calibrationKey();
  if (S.optCal?.key === key || S.optimize?.running) return;
  S.optCal = { key, pending: true };
  const config = searchConfig();
  const target = requiredMl() * screeningDoses(S.goals, tolDose(), S.optOptions.dose, 2, gapSpan(S.heat.gap, tolGap())).at(-1);
  compute('calibrate', { config, heat: { ...S.heat }, target, knob: knobFor(config.mode) })
    .then((cal) => {
      if (S.optCal?.key !== key) return;
      // Timed while a search kept every core busy: too slow to trust; time it again afterwards.
      if (S.optimize?.running) {
        S.optCal = null;
        return;
      }
      S.optCal = { key, cal };
      if ($('#optimize-dialog').open && !S.optimize?.running) renderOptimize();
    })
    .catch(() => {
      if (S.optCal?.key === key) S.optCal = { key, error: true };
      if ($('#optimize-dialog').open && !S.optimize?.running) renderOptimize();
    });
}
function estimateFor(level, { raw = false } = {}) {
  const cal = S.optCal?.key === calibrationKey() ? S.optCal.cal : null;
  if (!cal) return null;
  const seconds = estimateSeconds(planSearch(searchConfig(), S.heat, optSearchOptions(level)), cal, POOL_SIZE);
  return raw ? seconds : seconds * S.optSpeed.ratio;
}
// Learn this computer's speed from finished searches: blend measured ÷ predicted into the correction.
function learnSpeed(predicted, elapsed) {
  // Short runs are mostly worker start-up and would over-correct longer searches.
  if (!(predicted > 3 && elapsed >= 20)) return;
  const r = elapsed / predicted;
  const old = S.optSpeed;
  const ratio = old.runs ? Math.exp(0.5 * Math.log(old.ratio) + 0.5 * Math.log(r)) : r;
  S.optSpeed = { ratio: Math.min(6, Math.max(0.25, ratio)), runs: old.runs + 1 };
  store.set('tim-opt-speed', JSON.stringify(S.optSpeed));
}
function levelPlanText(plan) {
  const grid = `網格 ${plan.searchCell} mm 篩選與找窗口，${plan.verifyCell} mm 複核`;
  if (plan.geometries === 1) return `只搜尋膠量：${plan.screenDoses} 個膠量起步 → 找膠量窗口（二分 ${plan.bisections} 次）→ 在公差內 ${plan.band} 個點複核；${grid}；最多約 ${plan.coarse + plan.fine} 次試算`;
  const typed = plan.types.length > 1 ? '與每種圖樣最好的一組' : '';
  return `${plan.geometries} 組幾何 × ${plan.screenDoses} 個膠量篩選 → 前 ${plan.leaders} 組${typed}找膠量窗口（二分 ${plan.bisections} 次）→ 前 ${plan.checked} 組${typed}在公差內 ${plan.band} 個點複核；${grid}；最多約 ${plan.coarse + plan.fine} 次試算`;
}
// The optimiser window can be resized by its corner; a size the user chose is kept for next time.
const optDialog = $('#optimize-dialog');
function applyOptSize() {
  const size = readJson('tim-opt-size');
  if (!size) return;
  optDialog.style.width = `${Math.min(size.w, window.innerWidth - 8)}px`;
  optDialog.style.height = `${Math.min(size.h, window.innerHeight - 8)}px`;
}
optDialog.addEventListener('pointerdown', (e) => {
  const r = optDialog.getBoundingClientRect();
  if (e.clientX > r.right - 22 && e.clientY > r.bottom - 22) optDialog.dataset.userSized = '1';
});
new ResizeObserver(() => {
  if (optDialog.open && optDialog.dataset.userSized) store.set('tim-opt-size', JSON.stringify({ w: optDialog.offsetWidth, h: optDialog.offsetHeight }));
}).observe(optDialog);
export function openOptimize() {
  requestCalibration();
  applyOptSize();
  renderOptimize();
  optDialog.showModal();
}
const pathText = (c, pattern) =>
  c.mode === 'pattern' ? PATTERN_NAMES[pattern.pattern] : c.mode === 'point' ? `單點（${c.offsetX}, ${c.offsetY} mm）` : `直線 ${c.lineLength} mm（中心 ${c.offsetX}, ${c.offsetY}）`;
function optTimeText(o) {
  const elapsed = (performance.now() - o.startedAt) / 1000;
  const p = o.progress || 0;
  const byProgress = p > 0.02 ? (elapsed * (1 - p)) / p : null;
  const byEstimate = o.estimate != null ? Math.max(0, o.estimate - elapsed) : null;
  const w = Math.min(1, p / 0.3);
  const left = byProgress === null ? byEstimate : byEstimate === null ? byProgress : w * byProgress + (1 - w) * byEstimate;
  return `已用 ${clockText(elapsed)}${left === null ? '' : ` · 預估剩 ${clockText(Math.max(0, left))}`}`;
}
function updateOptRunning() {
  const o = S.optimize;
  if (!o?.running) return;
  const bar = $('#optimize-body .progress i');
  if (bar) bar.style.width = `${(o.progress || 0) * 100}%`;
  const st = $('#opt-status');
  if (st) st.textContent = `${o.label || '準備中…'}（${Math.round((o.progress || 0) * 100)}%）`;
  const tm = $('#opt-time');
  if (tm) tm.textContent = optTimeText(o);
}
// Search variables: each one fixed at the current setting or searched (range or options).
const optVars = () => {
  const v = S.optOptions.vars || {};
  return Object.fromEntries(Object.entries(VARS_DEFAULT).map(([k, d]) => [k, { ...d, ...(v[k] || {}) }]));
};
const optSearchOptions = (level) => ({ ...S.optOptions, tolerance: tolDose(), gapTolerance: tolGap(), level, knob: S.dose.knob, pointKnob: S.dose.pointKnob, vars: optVars() });
const currentTypeLabel = () => (S.config.mode === 'pattern' ? PATTERN_NAMES[S.pattern.pattern] : S.config.mode === 'point' ? '單點' : '直線');
const typeCounts = (space) =>
  space.types.map((t) => `${TYPE_LABEL[t]} ${space.geometries.filter((g) => g.type === t).length}`).join('、');
const valueList = (values, unit) => (values.length > 6 ? `${values.slice(0, 3).join('、')} … ${values.at(-1)} ${unit}（${values.length} 個）` : `${values.join('、')} ${unit}`);
function varsTable(running, level) {
  const v = optVars();
  const space = searchSpace(searchConfig(), S.heat, level.candidates, v, S.dose.knob);
  const auto = autoRanges(searchConfig(), S.heat);
  const types = space.types;
  const moving = types.some((t) => t !== 'point');
  const pitched = types.some((t) => t === 'serpentine' || t === 'spiral');
  const anyPattern = types.some((t) => t !== 'point' && t !== 'straight');
  const off = running ? 'disabled' : '';
  const toggle = (k, fixedText, on) =>
    `<div class="seg small var-toggle" role="group"><button type="button" data-var="${k}" data-search="0" class="${on ? '' : 'active'}" ${off}>固定 ${esc(fixedText)}</button><button type="button" data-var="${k}" data-search="1" class="${on ? 'active' : ''}" ${off}>搜尋</button></div>`;
  const range = (k, [lo, hi], unit, digits) =>
    `<span class="var-range"><input type="number" data-var="${k}" data-bound="min" value="${v[k].min ?? ''}" placeholder="${fmt(lo, digits)}" step="any" min="0" ${off}> – <input type="number" data-var="${k}" data-bound="max" value="${v[k].max ?? ''}" placeholder="${fmt(hi, digits)}" step="any" min="0" ${off}> ${unit}</span>`;
  const values = (list, unit) => `<small class="var-values">${list.length > 6 ? `${list.slice(0, 3).join('、')} … ${list.at(-1)}` : list.join('、')} ${unit}</small>`;
  const na = '<td colspan="2" class="muted var-na">—</td>';
  const speeds = space.speeds;
  const speedLocked = space.speedLocked || S.dose.knob === 'motion';
  // A slow choice: even the fastest speed takes over a minute on the current path.
  const pathMm = currentPathLength(searchConfig(), S.heat);
  const slowest = pathMm / Math.max(...speeds);
  const slowNote =
    moving && slowest > 60
      ? `<small class="warn">${v.speed.search && !speedLocked ? '速度上限' : '目前速度'} ${fmt(Math.max(...speeds), 1)} mm/s 走完目前路徑（約 ${fmt(pathMm, 0)} mm）就要約 ${fmt(slowest, 0)} s${tip('速度很慢通常是針嘴太細或壓力不夠，週期會很長。可把針嘴改成「自動」、提高速度範圍上限，或先在設備頁用實測出膠量校正。')}</small>`
      : '';
  const rows = [
    [
      '圖樣種類',
      '可勾選蛇形、螺旋、米字形、N 形、外框、單點、中心線。N 形、外框和米字形沒有路徑間距，只搜尋邊界內縮。單點放在熱源中心（目前路徑本來就是單點時用目前點位），用自己的膠量調整方式。',
      `<td>${toggle('pattern', currentTypeLabel(), v.pattern.search)}</td><td>${
        v.pattern.search
          ? SEARCH_PATTERNS.map((t) => `<label class="chk"><input type="checkbox" data-var="pattern" data-option="${t}" ${v.pattern.options.includes(t) ? 'checked' : ''} ${off}>${TYPE_LABEL[t]}</label>`).join('')
          : ''
      }</td>`,
      types.length,
    ],
    [
      '路徑間距',
      '只用於蛇形、螺旋。範圍留空為自動：熱源短邊的 1/12 到 1/4（等比），再加上目前值。',
      pitched ? `<td>${toggle('spacing', `${S.pattern.spacing} mm`, v.spacing.search)}</td><td>${v.spacing.search ? `${range('spacing', auto.spacing, 'mm', 1)}${values(space.spacings, 'mm')}` : ''}</td>` : na,
      pitched ? space.spacings.length : '—',
    ],
    [
      '邊界內縮',
      '依熱源的圖樣共用；單點、直線沒有。範圍留空為自動：1 mm 到 max(4 mm, 短邊/5)（等差），再加上目前值。',
      anyPattern ? `<td>${toggle('inset', `${S.pattern.edgeInset} mm`, v.inset.search)}</td><td>${v.inset.search ? `${range('inset', auto.inset, 'mm', 1)}${values(space.insets, 'mm')}` : ''}</td>` : na,
      anyPattern ? space.insets.length : '—',
    ],
    [
      '螺旋起點',
      '只用於螺旋：外向內或中心向外。',
      types.includes('spiral') ? `<td>${toggle('spiralDirection', DIRECTION_LABEL[S.pattern.spiralDirection] || '外向內', v.spiralDirection.search)}</td><td>${v.spiralDirection.search ? '<small class="var-values">外向內、中心向外</small>' : ''}</td>` : na,
      types.includes('spiral') ? (v.spiralDirection.search ? 2 : 1) : '—',
    ],
    [
      '移動速度',
      '只用於會移動的路徑。搜尋時每組幾何從這個範圍自己選一個速度（和針嘴一起選），不增加壓合次數：在壓力（轉速）範圍內鋪得出整個膠量範圍、膠條最接近針嘴大小、週期不超過週期上限（未設定時以 30 s 為參考）。膠量調整選「調移動速度」時速度用來調膠量，不能同時搜尋。範圍留空為自動：目前速度的 ¼–2 倍，再加上目前路徑點膠約 5–60 s 的速度。',
      !moving
        ? na
        : speedLocked
          ? '<td colspan="2" class="var-na"><small class="warn">膠量調整為「調移動速度」，不能同時搜尋速度</small></td>'
          : `<td>${toggle('speed', `${fmt(S.config.speed, 1)} mm/s`, v.speed.search)}</td><td>${v.speed.search ? `${range('speed', auto.speed, 'mm/s', 1)}${values(speeds, 'mm/s')}` : ''}${slowNote}</td>`,
      moving && !speedLocked && v.speed.search ? `<span tabindex="0" data-tip="每組幾何從 ${speeds.length} 個速度中選 1 個，不增加組數。">選 1</span>` : '—',
    ],
    [
      '針嘴',
      '自動：每組幾何從整數 G 數的標準針頭（25G 0.25 mm 到 8G 3.43 mm，對照表在設備頁「虛擬針嘴內徑」的 ?）中，和移動速度一起選一支：在壓力（轉速）範圍內鋪得出整個膠量範圍，膠條又最接近針嘴大小（G 數越大越細）。固定：每組都用目前針嘴。',
      `<td colspan="2"><select data-opt="nozzle" ${off}><option value="auto" ${nozzleMode(S.optOptions.nozzle) === 'auto' ? 'selected' : ''}>自動（與速度一起選）</option><option value="fixed" ${nozzleMode(S.optOptions.nozzle) === 'fixed' ? 'selected' : ''}>固定目前 ${esc(needleLabel(S.config.diameter))}</option></select></td>`,
      '—',
    ],
    [
      '針嘴離面高度',
      `針嘴碰到膠的結果不能用。碰到有兩種：一趟的膠就高於針嘴（埋針）；或路徑重複經過時，碰到前一趟疊起來的膠（疊膠碰針）。\n自動上調：每次試算若會碰到，就把針嘴提高 ${STANDOFF_STEP} mm 重算，直到不碰為止（最高 ${STANDOFF_MAX} mm），壓合也從那個針距鋪出的膠形開始。複核時整個公差範圍用同一個針距：膠量最多那一點需要的高度。\n固定：維持目前的 ${fmt(S.config.standoff, 1)} mm，會碰到的結果判為「碰針」、不算達標。\n注意：模型沒有算膠堆自重攤平，疊高偏高（米字形中心最明顯），上調的量因此偏保守。針距超過膠條自然高度 2 倍時，膠會先懸空再落下、落點偏後，模型沒有算這一段；表格會標出，同樣膠量時這種組合排在後面。`,
      `<td colspan="2"><select data-opt="standoff" ${off}><option value="raise" ${standoffMode(S.optOptions.standoff) === 'raise' ? 'selected' : ''}>自動上調（碰到膠就 +${STANDOFF_STEP} mm）</option><option value="fixed" ${standoffMode(S.optOptions.standoff) === 'fixed' ? 'selected' : ''}>固定目前 ${fmt(S.config.standoff, 1)} mm（碰到就不達標）</option></select></td>`,
      '—',
    ],
    [
      '膠量',
      '一定搜尋：每組幾何在這個範圍（標稱間隙的需求倍數）內找出「公差內都達標」的膠量窗口。',
      `<td><small>一定搜尋</small></td><td><span class="var-range"><input type="number" data-opt="dose0" value="${S.optOptions.dose[0]}" min="0.05" max="5" step="any" ${off}> – <input type="number" data-opt="dose1" value="${S.optOptions.dose[1]}" min="0.1" max="6" step="any" ${off}> × 需求</span></td>`,
      '窗口',
    ],
  ];
  const total = space.geometries.length;
  const heavy = total > 400;
  const fixedText = `其他固定條件：熱源 ${S.heat.shape === 'circle' ? `Ø${S.heat.width}` : `${S.heat.width} × ${S.heat.depth}`} mm、間隙 ${S.heat.gap} mm、${MATERIALS[S.config.material].name}、加速度 ${S.config.acceleration} mm/s²、${standoffMode(S.optOptions.standoff) === 'raise' ? `針距由 ${S.config.standoff} mm 起（碰到膠自動上調）` : `針距 ${S.config.standoff} mm`}、收尾設定、壓合 ${S.heat.pressKgf} kgf／${PLATE_NAMES[plateOf(S.heat)]}／${AIR_MODE_SHORT[S.heat.airMode]}。`;
  return {
    total,
    space,
    title: `搜尋變數${tip(fixedText)}`,
    html: `<div class="vars-scroll"><table class="vars"><thead><tr><th>變數</th><th>固定／搜尋</th><th>範圍或選項</th><th>候選</th></tr></thead><tbody>${rows
      .map(([name, note, cells, n]) => `<tr><th scope="row">${name}${tip(note)}</th>${cells}<td class="mono">${n}</td></tr>`)
      .join('')}</tbody></table></div>
    <p class="var-total ${heavy ? 'warn' : ''}">合計 ${total} 組幾何${space.types.length > 1 ? `（${typeCounts(space)}）` : ''}${heavy ? `　組合很多${total > 3000 ? '，超過 3,000 組無法開始' : '，時間會變長'}` : ''}${tip(`每多搜尋一個變數，主要增加第一階段的篩選次數；找窗口與複核只處理前幾名${space.types.length > 1 ? '，另外每種圖樣的最佳組都會找窗口，方便比較' : ''}。組合太多時可減少搜尋變數、縮小範圍或降低精細度。`)}</p>`,
  };
}
/**
 * The last search judged by the goals, tolerances, cycle limit and order as they are now (optimize.js: rejudge). An
 * automatic tolerance is the one of the dispenser and gap that were searched, not of what the page shows by now.
 */
const optResult = () => {
  const o = S.optimize;
  if (!o?.result) return null;
  return rejudge(o.result, { goals: S.goals, tolerance: tolDose(o.config.architecture), gapTolerance: tolGap(o.heat.gap), cycleLimit: S.optOptions.cycleLimit, objective: S.optOptions.objective });
};
const OBJECTIVE_NAMES = { material: '膠量最少', rise: '溫升最低' };
// What to do about a goal that cannot be met together with the others.
const GOAL_ADVICE = { coverage: '降低覆蓋目標', rise: '放寬溫升上限或縮小組裝間隙', overflow: '放寬溢膠上限', seat: '加長保壓時間或加大壓合力（壓合頁）', pressTime: '放寬壓合時間上限或加大壓合力' };
const LONG_PRESS = 120;
 // s: above this the page says how long the press takes when no limit is set
export function renderOptimize() {
  if (!S.optimize?.running) requestCalibration();
  const o = S.optimize || {};
  const opt = S.optOptions;
  const r = optResult();
  const running = Boolean(o.running);
  const body = $('#optimize-body');
  const rows = r ? r.candidates.slice(0, 12) : [];
  const best = rows[0];
  const anyPass = rows.some((x) => x.pass);
  // The tolerances as they are now, and the band the results were run across (with the goals of their dose windows).
  const now = r ? spreadText(r.tolerance, r.gapTolerance) : '';
  const band = r ? spreadText(r.searched.tolerance, r.searched.gapTolerance) : '';
  const withGap = r?.searched.gapTolerance > 0;
  const sg = r?.searched.goals;
  const names = (keys, fallback, g = sg) => (keys?.length ? keys : [fallback]).map((k) => GOAL_TEXT[k](g)).join('、');
  const lowSide = (x) => names(x.lowBy, 'coverage');
  const highSide = (x) => names(x.highBy, 'overflow');
  const advice = (keys) => [...new Set(keys)].map((k) => GOAL_ADVICE[k]).join('，或');
  const level = levelOf(opt.level);
  const plan = planSearch(searchConfig(), S.heat, optSearchOptions(level.level));
  const vt = varsTable(running, level);
  const space = r?.space;
  const knobOfRow = (x) => x.knobInfo || r.knob;
  const motionOfRow = (x) => motionOf(x.mode || o.config.mode);
  const mv = (x) => {
    const m = motionOfRow(x);
    return `${fmt(x.settings[m.key], m.digits)} ${m.unit}`;
  };
  const moved = (x) => {
    const speed = motionOfRow(x).key === 'speed';
    if (x.motionAtLimit) return speed ? (x.settings.speed <= 1 + 1e-9 ? '速度已到下限' : '速度已到上限') : '開膠時間已到極限';
    return speed ? (x.settings.speed < (x.speed ?? o.config.speed) ? '已降速' : '已提速') : '已改時間';
  };
  // What caps the dose of a row: nozzle, drive at its end, motion at its end.
  const capWhy = (x) => {
    const k = knobOfRow(x);
    const top = k.id === 'drive' ? `${k.label}上限 ${fmt(k.hi, 0)} ${k.unit}、` : '';
    return `${needleLabel(x.diameter)} 針嘴、${top}${motionOfRow(x).label} ${mv(x)}`;
  };
  const doseText = (x) => {
    const k = knobOfRow(x);
    return `${k.id === 'drive' ? `${k.label} ${fmt(x.knobValue, 0)} ${k.unit}、` : ''}${motionOfRow(x).label} ${mv(x)}`;
  };
  const typeText = (x) => `${TYPE_LABEL[x.type] || ''}${x.type === 'spiral' ? `（${DIRECTION_LABEL[x.spiralDirection]}）` : ''}`;
  const geoParts = (x) =>
    [
      x.spacing != null && (x.type === 'serpentine' || x.type === 'spiral') ? `間距 ${x.spacing}` : '',
      x.mode === 'pattern' ? `內縮 ${x.edgeInset}` : '',
      x.mode === 'pattern' || r?.nozzle === 'auto' ? esc(needleLabel(x.diameter)) : '',
      space?.varies.speed && x.mode !== 'point' && x.speed != null ? `設定 ${fmt(x.speed, x.speed < 10 ? 1 : 0)} mm/s` : '',
    ].filter(Boolean);
  const geoText = (x) => `${typeText(x)}${geoParts(x).length ? `、${geoParts(x).join('、').replace(/間距 ([\d.]+)/, '間距 $1 mm').replace(/內縮 ([\d.]+)/, '內縮 $1 mm')}` : ''}、`;
  const shift = (p) =>
    Math.abs(p.shift) < 1e-9 && Math.abs(p.gapMm - r.gapMm) < 1e-9
      ? withGap ? '標稱' : '標稱膠量'
      : `膠量 ${p.shift > 0 ? '+' : '−'}${pctText(Math.abs(p.shift))}%${Math.abs(p.gapMm - r.gapMm) > 1e-9 ? `、間隙 ${mmText(p.gapMm)} mm` : ''}`;
  const laidNote = (p) => (p.capped ? `（目標 ${fmt(p.factor, 2)}×，設備只鋪出 ${fmt(p.laid, 2)}×）` : p.fallback ? '（壓力到極限，改速度達成）' : '');
  // One column of results: the value at the nominal dose over the worst one within the tolerance.
  const COLUMN = {
    coveredPercent: { name: '覆蓋', show: (v) => fmt(v, 1), unit: '%', bad: (x) => judge(x, S.goals).short > 1e-9 },
    squeezeOutMm: { name: '溢膠', show: (v) => fmt(v, 1), unit: 'mm', bad: (x) => judge(x, S.goals).over > 1e-9 },
    bondLineMm: { name: '膠層厚度', show: thicknessText, unit: 'mm', bad: (x) => !judge(x, S.goals).seated },
    rise: { name: '溫升', show: (v) => fmt(v, 2), unit: '°C', bad: (x) => judge(x, S.goals).hot > 1e-9 },
    pressTime: { name: '壓合時間', show: pressTimeText, unit: '', bad: (x) => judge(x, S.goals).slow > 1e-9 },
  };
  const stopNote = (p) => (p.stalled === 'time' ? '（保壓時間到，沒壓到墊片）' : p.stalled === 'yield' ? '（壓合力推不動，沒壓到墊片）' : '');
  const metricCell = (x, key) => {
    const c = COLUMN[key];
    const off = key === 'bondLineMm' || key === 'pressTime' ? stopNote : () => '';
    const far = (p) => (key === 'squeezeOutMm' ? `（最遠 ${fmt(p.squeezeOutMaxMm, 1)}）` : '');
    const text = x.bandPoints?.length ? `公差內各點的${c.name}（判定看最差的一點）：\n${x.bandPoints.map((p) => `${shift(p)}${laidNote(p)}：${c.show(p[key])}${c.unit ? ` ${c.unit}` : ''}${far(p)}${off(p)}`).join('\n')}` : key === 'squeezeOutMm' ? `最遠的一點 ${fmt(x.squeezeOutMaxMm, 1)} mm` : off(x);
    // The bond line needs its second line only where it differs: on the spacer every dose ends at the gap.
    const worst = x.worst && !(key === 'bondLineMm' && x.worst.stalled === null) ? x.worst : null;
    return `<span class="${!x.worst && c.bad(x) ? 'warn' : ''}" ${text ? `data-tip="${esc(text)}" tabindex="0"` : ''}>${c.show(x[key])}${worst ? `<small class="${c.bad(worst) ? 'warn' : ''}">最差 ${c.show(worst[key])}</small>` : ''}</span>`;
  };
  // Where a checked result misses: the worst dose of the tolerance band, by goal.
  const missText = (x) => {
    if (!x.bandPoints?.length) return '';
    const g = S.goals;
    const j = judge(x.worst, g);
    const at = (key, dir) => x.bandPoints.reduce((a, b) => (dir * b[key] > dir * a[key] ? b : a));
    const off = x.bandPoints.find((p) => p.stalled !== null);
    return [
      j.short > 1e-9 ? `${shift(at('coveredPercent', -1))}時覆蓋只有 ${fmt(x.worst.coveredPercent, 1)}%（目標 ${g.coverage}%）` : '',
      j.over > 1e-9 ? `${shift(at('squeezeOutMm', 1))}時溢膠 ${fmt(x.worst.squeezeOutMm, 1)} mm（上限 ${g.overflow} mm）` : '',
      off ? `${shift(at('bondLineMm', 1))}時膠層停在 ${thicknessText(x.worst.bondLineMm)} mm，沒壓到墊片（間隙 ${thicknessText(x.worst.gapMm)} mm；${off.stalled === 'time' ? '保壓時間不夠' : '壓合力推不動'}）` : '',
      j.hot > 1e-9 ? `${shift(at('rise', 1))}時溫升 ${fmt(x.worst.rise, 2)} °C（上限 ${g.rise} °C）` : '',
      j.slow > 1e-9 ? `${shift(at('pressTime', 1))}時要壓 ${pressTimeText(x.worst.pressTime)}（上限 ${pressTimeText(g.pressTime)}）` : '',
    ]
      .filter(Boolean)
      .join('；');
  };
  // Short verdicts; the details are in the hover note.
  const badge = (cls, text, note) => `<span class="${cls}" tabindex="0" data-tip="${esc(note)}">${text}</span>`;
  // A marginal recommendation: how close its overflow is, and the first steadier pass (more material) if any.
  const marginalNote = (x) => {
    const steady = r.candidates.find((c) => c.pass && !c.marginal);
    const at = steady ? r.candidates.indexOf(steady) : -1;
    const others = r.candidates.some((c) => c.pass && c !== x);
    return `最差溢膠 ${fmt(x.worst.squeezeOutMm, 2)} mm，離上限只差 ${fmt(x.passMargin.overflow, 2)} mm，在計算誤差（約 ${fmt(x.passMargin.overflowNoise, 2)} mm）之內${
      steady
        ? `；${at < rows.length ? `第 ${at + 1} 列` : '表中有一組'}溢膠餘裕 ${fmt(steady.passMargin.overflow, 2)} mm，但膠量多約 ${fmt((steady.depositedMl / x.depositedMl - 1) * 100, 0)}%`
        : others
          ? '；其他達標組合也一樣貼近上限'
          : ''
    }。請在膠量 +${pctText(r.searched.tolerance)}%${withGap ? `、間隙 ${mmText(Math.max(0.02, r.gapMm - r.searched.gapTolerance))} mm` : ''} 的情況下實測確認溢膠。`;
  };
  const rowVerdict = (x) => {
    const passed = `在 ${fmt(r.verifyCell, 2)} mm 網格、${band} 內 ${r.band} 個點都達到${goalsText(S.goals)}`;
    const room = x.passMargin ? `最差溢膠 ${fmt(x.worst.squeezeOutMm, 2)} mm，離上限${x.marginal ? '只差' : '還有'} ${fmt(x.passMargin.overflow, 2)} mm` : '';
    // Badge text and style come from the list the glossary under the table explains (v3.1.1).
    const verdict = (id, note, text = VERDICTS[id].label) => badge(VERDICTS[id].cls, text, note);
    if (x.pass && x.marginal) return verdict('marginal', `${passed}，但${room}，在計算誤差（約 ${fmt(x.passMargin.overflowNoise, 2)} mm）之內，實際可能超過。同一段膠量內排在穩健的結果後面。`);
    if (x.pass) return verdict('pass', `${passed}。${room ? `${room}（大於計算誤差，約 ${fmt(x.passMargin.overflowNoise, 2)} mm）。` : ''}`);
    // v3.1: a needle that touches glue rules the result out, whatever its coverage.
    if (x.needleClear === false) {
      const z = x.settings?.standoff;
      const what = x.bead?.buried
        ? `一趟的${x.mode === 'point' ? '膠點' : '膠條'}高 ${fmt(x.bead.beadHeight, 2)} mm，高於針嘴離面 ${fmt(z, 1)} mm（埋針）`
        : `路徑重複經過的地方，膠疊到針嘴的高度（最高約 ${fmt(x.bead?.stack?.maxHeight, 2)} mm，針嘴離面 ${fmt(z, 1)} mm）`;
      const where = x.bandPoints?.some((p) => !p.needleClear) && x.bandPoints.find((p) => !p.needleClear);
      return verdict(
        'needle',
        `${what}${where ? `；公差內「${shift(where)}」那一點會碰到` : ''}。針嘴碰到膠的結果不能用。${
          r.standoff === 'raise' ? `已每次 ${STANDOFF_STEP} mm 調到上限 ${STANDOFF_MAX} mm 仍會碰到：請減少膠量、換不重複經過的圖樣或較粗的膠條。` : '「針嘴離面高度」改成「自動上調」會自動把針嘴調高，或先在路徑頁提高針嘴離面高度。'
        }`,
      );
    }
    if (!x.reached || x.bandPoints?.some((p) => p.capped))
      return verdict('equipment', `${capWhy(x)}都已到極限，${x.capFactor ? `最多只鋪得出約 ${fmt(x.capFactor, 2)}× 需求，` : ''}達不到需要的膠量。針嘴改「自動」或換粗一點、放寬速度範圍，或先用實測出膠量校正（設備頁）。`);
    if (!x.cycleOk) return verdict('cycle', `週期 ${fmt(x.cycle, 1)} s 超過週期上限。`);
    if (x.coarsePass) return verdict('pending', `粗網格（${fmt(r.searchCell, 2)} mm）的膠量窗口夠寬，但還沒以細網格在公差內複核；精細度提高或往下複核時才會確認。`);
    if (x.recheck) return verdict('recheck', `搜尋時的條件是${goalsText(sg)}、${band}；標稱膠量符合現在的條件，但${x.verified ? `現在的公差（${now}）和複核過的範圍不同` : '膠量窗口是照原本的條件找的'}，膠量${withGap ? '和間隙' : ''}漂移時合不合格還不知道。`);
    // The bond line comes first: off the spacer, coverage and overflow belong to a joint that is not the one wanted.
    const j = judge(x.worst || x, S.goals);
    if (x.verified) {
      const note = `以公差內最差的一點判定：${missText(x) || '有膠量點設備達不到'}。標稱膠量本身可能達標，但量產漂移（${band}）時會不夠。`;
      if (!j.seated) return verdict('seat', note);
      const text = missedAmount(j);
      if (text) return verdict('short', note, text);
      if (j.hot > 1e-9) return verdict('hot', note, hotLabel(fmt(j.hot, 2)));
      if (j.slow > 1e-9) return verdict('slow', note, slowLabel(pressTimeText(j.slow)));
      return verdict('partial', note);
    }
    if (j.pass) return x.screenedOnly ? verdict('unfinished', '只在篩選膠量算過，還沒找膠量窗口與複核。') : verdict('narrow', `標稱膠量達標，但可行窗口比公差（${now}）窄，量產漂移時可能超出目標。`);
    const note = `標稱膠量就未達標：覆蓋 ${fmt(x.coveredPercent, 1)}%、溢膠 ${fmt(x.squeezeOutMm, 1)} mm、膠層 ${thicknessText(x.bondLineMm)} mm${stopNote(x)}、溫升 ${fmt(x.rise, 2)} °C、壓合 ${pressTimeText(x.pressTime)}（目標：${goalsText(S.goals)}）。`;
    if (!j.seated) return verdict('seat', note);
    const text = missedAmount(j);
    return text ? verdict('short', note, text) : j.hot > 1e-9 ? verdict('hot', note, hotLabel(fmt(j.hot, 2))) : verdict('slow', note, slowLabel(pressTimeText(j.slow)));
  };
  const knobCell = (x) => {
    const k = knobOfRow(x);
    const avg = x.bead?.averageSpeed;
    const note = `${doseText(x)}${x.fallback ? `；${k.label}已到範圍極限，改以${motionOfRow(x).label}達到膠量${x.motionAtLimit ? `，但${motionOfRow(x).label}也已到極限：這支針嘴出不了需要的膠量` : ''}` : ''}${avg ? `。實際平均移動速度約 ${fmt(avg, 0)} mm/s（轉角與加速度會讓它低於設定速度）` : ''}。`;
    const main = k.id === 'drive' ? `${fmt(x.knobValue, 0)} ${k.unit}<small>${mv(x)}${x.fallback ? `<b class="warn">・${moved(x)}</b>` : ''}</small>` : `${mv(x)}`;
    return `<span tabindex="0" data-tip="${esc(note)}">${main}</span>`;
  };
  const windowCell = (x) => {
    if (x.screenedOnly) return '<small class="muted">只篩選</small>';
    // The window belongs to the goals of the search; after a change it is shown as such.
    const old = r.changed?.goals ? '這是搜尋時舊目標的窗口，要看新目標的窗口請重新搜尋。' : '';
    const mark = old ? '<small class="warn">舊目標</small>' : '';
    if (x.fCov === null && x.capFactor != null)
      return badge('warn', `設備上限 ${fmt(x.capFactor, 2)}×`, `${capWhy(x)}時最多只鋪得出約 ${fmt(x.capFactor, 2)}× 需求，還沒到${lowSide(x)}需要的膠量；不是圖樣做不到。針嘴改「自動」或換粗一點、放寬速度範圍。${old}`) + mark;
    if (x.fCov === null) return badge('warn', x.lowBy?.includes('coverage') === false ? '達不到溫升' : '達不到覆蓋', `膠量範圍內最多到 ${fmt(r.dose[1], 2)}× 都達不到${lowSide(x)}。${old}`) + mark;
    if (x.fOvf === null) return badge('warn', !x.highBy?.length || x.highBy.includes('overflow') ? '下限即溢膠' : x.highBy.includes('seat') ? '下限即壓不到位' : '下限即壓太久', `膠量範圍下限 ${fmt(r.dose[0], 2)}× 就已經達不到${highSide(x)}。${old}`) + mark;
    if (x.fCov > x.fOvf) return badge('warn', '無窗口', `目標衝突：${lowSide(x)} 需要 ≥ ${fmt(x.fCov, 2)}× 膠量，但${highSide(x)} 只允許 ≤ ${fmt(x.fOvf, 2)}×。${old}`) + mark;
    const supported = x.supportedTol != null ? `${withGap ? `左界是在間隙 +${mmText(r.searched.gapTolerance)} mm 時找的，右界是在 −${mmText(r.searched.gapTolerance)} mm 時找的，已經把間隙公差算進去。` : ''}這個窗口最多可承受約 ±${fmt(x.supportedTol * 100, 0)}% 的膠量漂移（標稱放在窗口正中時）。` : '';
    const capped = x.capFactor != null ? `右界受設備上限（約 ${fmt(x.capFactor, 2)}×）限制。` : '';
    return `<span tabindex="0" data-tip="${esc(`${lowSide(x)} 至少要 ${fmt(x.fCov, 2)}×，${highSide(x)} 最多 ${fmt(x.fOvf, 2)}×。${supported}${capped}${old}`)}">${fmt(x.fCov, 2)}–${fmt(x.fOvf, 2)}×${mark || (x.margin !== null ? `<small class="${x.margin < r.tolerance - 1e-9 ? 'warn' : ''}">餘裕 ±${fmt(x.margin * 100, 0)}%</small>` : '')}</span>`;
  };
  const beadCellX = (x) => {
    const b = x.bead;
    if (!b) return '—';
    if (b.speedRatio === null) return b.drags ? badge('warn', '針嘴埋入', '膠點高於針嘴離面高度：針嘴埋在膠裡，易拖膠、沾針。') : '—';
    const warn = b.state !== 'ok' || b.drags;
    const buried = b.buried ?? (b.drags && !b.stack?.contact);
    const text = `${b.state === 'stretched' ? '被拉細' : b.state === 'piled' ? '堆疊' : '良好'} ×${fmt(b.speedRatio, 1)}${buried ? '・埋針' : ''}${b.stack?.contact ? '・疊膠碰針' : ''}`;
    const note = `${beadTipText(b, x.diameter)}${b.stack?.contact ? `\n${stackText(b.stack, b.standoff)}排序時當作埋針扣分。` : ''}`;
    return `<span class="${warn ? 'warn' : ''}" tabindex="0" data-tip="${esc(note)}">${text}</span>`;
  };
  // The table's bead cell: the bead verdict over the needle bore it is measured against.
  // Nozzle height of a row: what the search raised it to, and whether the paste then hangs before it lands.
  const standoffNote = (x) => {
    const z = x.settings?.standoff;
    if (!(z > 0)) return '';
    const up = x.standoffRaised > 0;
    const rope = ropeHeight(x.bead);
    const high = up && z > rope + 1e-9;
    const text = `針距 ${fmt(z, z % 1 ? 1 : 0)} mm${up ? `（+${fmt(x.standoffRaised, 0)}）` : ''}`;
    if (!up && x.needleClear !== false) return `<small>${text}</small>`;
    const note =
      x.needleClear === false
        ? `針嘴離面 ${fmt(z, 1)} mm 仍會碰到膠${r?.standoff === 'raise' ? `（已調到上限 ${STANDOFF_MAX} mm）` : '（針距固定）'}。`
        : `原本 ${fmt(z - x.standoffRaised, 1)} mm 會碰到膠，每次 ${STANDOFF_STEP} mm 往上調到 ${fmt(z, 1)} mm 才不碰（疊膠最高約 ${fmt(x.bead?.stack?.maxHeight, 1)} mm）。${
            high
              ? `這個高度是膠條自然高度（${fmt(x.bead.freeHeight, 2)} mm）的 ${fmt(z / x.bead.freeHeight, 1)} 倍：膠離開針孔後要先懸空才落到面上，落點在針嘴後方、轉角會切角，模型沒有算這一段。同樣膠量時排在不需要調這麼高的組合後面。`
              : ''
          }模型沒有算膠堆自重攤平，實際需要的高度可能較低。`;
    return `<small class="${high || x.needleClear === false ? 'warn' : ''}" tabindex="0" data-tip="${esc(note)}">${text}${high ? '・偏高' : ''}</small>`;
  };
  const beadRowCell = (x) => `${beadCellX(x)}${x.diameter > 0 ? `<small>內徑 ${fmt(x.diameter, 2)} mm</small>` : ''}${standoffNote(x)}`;
  const geoCell = (x) => `<b>${typeText(x)}</b>${geoParts(x).length ? `<small>${geoParts(x).join(' · ')}</small>` : ''}`;
  const head = (label, note, sub = '') => `<th>${label}${tip(note)}${sub ? `<br><small>${sub}</small>` : ''}</th>`;
  const kinds = vt.space.types;
  const knobSelect = (kind) =>
    `<label>膠量調整${kinds.includes('point') && kinds.some((t) => t !== 'point') ? (kind === 'point' ? '（單點）' : '（線／圖樣）') : ''}${tip('與左上「膠量列」共用。調壓力（轉速）時速度不變，壓力到極限才改速度；也可只調速度（單點：開膠時間）。')} <select data-opt="knob" data-kind="${kind}" ${running ? 'disabled' : ''}>${knobChoices(kind === 'point' ? 'point' : 'pattern')
      .map(([v, t]) => `<option value="${v}" ${v === (kind === 'point' ? S.dose.pointKnob : S.dose.knob) ? 'selected' : ''}>${t}</option>`)
      .join('')}</select></label>`;
  const estimateLabel = (l) => (S.optCal?.pending ? '估算中…' : S.optCal?.error ? '無法估算' : durationText(estimateFor(l.level)));
  const levelNote = `${level.name}：${levelPlanText(plan)}；${POOL_SIZE} 個執行緒並行。\n時間依這台電腦試算一次後估計${S.optSpeed.runs ? `，並已依前 ${S.optSpeed.runs} 次搜尋的實際時間校正` : '；第一次搜尋完成後會依實際時間自動校正'}，實際仍會隨夾氣多寡與膠量差 ±30–50%。`;
  body.innerHTML = `
  <div class="opt-controls">
    ${goalControls()}
    <div class="goal-controls">
      <b class="tol-title">公差${tip('標稱設定之外，還要在這兩個公差內都達標才算「達標」：膠少又遇到間隙大時看覆蓋，膠多又遇到間隙小時看溢膠與能不能壓到位。和結果卡的「公差檢查」共用同一組數字。')}</b>
      ${toleranceFields({ off: running ? 'disabled' : '' })}
      <label>排序${tip('達標的組合誰排前面。\n膠量最少：膠量每 3% 一級，同級內選膠條好、週期短的；標稱膠量取可行窗口裡最少的。\n溫升最低：先比公差內最高的溫升（每 1% 一級），再比膠量；標稱膠量取窗口裡溫升已經降到底的最少膠量。只計膠層這一段的溫升。')} <select data-opt="objective" ${running ? 'disabled' : ''}>${Object.entries(OBJECTIVE_NAMES)
        .map(([v, t]) => `<option value="${v}" ${v === opt.objective ? 'selected' : ''}>${t}</option>`)
        .join('')}</select></label>
      ${kinds.some((t) => t !== 'point') ? knobSelect('path') : ''}
      ${kinds.includes('point') ? knobSelect('point') : ''}
      <label>週期上限${tip(`超過的組合不算達標。未設定時以 ${CYCLE_REFERENCE} s 為參考：選針嘴與速度、以及膠量相近的組合排序時，較慢的會扣分。`)} <input type="number" data-opt="cycleLimit" value="${opt.cycleLimit ?? ''}" min="1" max="600" step="any" placeholder="不限" ${running ? 'disabled' : ''}> s</label>
    </div>
  </div>
  <div class="opt-vars"><span class="opt-levels-title">${vt.title}</span>${vt.html}</div>
  <div class="opt-levels">
    <span class="opt-levels-title">搜尋精細度${tip(levelNote)}</span>
    <div class="levels" role="radiogroup" aria-label="搜尋精細度">${SEARCH_LEVELS.map(
      (l) => `<button type="button" role="radio" data-level="${l.level}" aria-checked="${l.level === level.level}" class="${l.level === level.level ? 'active' : ''}" ${running ? 'disabled' : ''}><b>${l.level}．${l.name}</b><span>${estimateLabel(l)}</span></button>`,
    ).join('')}</div>
    ${running ? '' : `<button class="primary" id="opt-run" ${vt.total > 3000 ? 'disabled' : ''}>${ICONS.spark}<span>${r ? '重新搜尋' : '開始搜尋'}</span></button>`}
  </div>
  ${
    running
      ? `<div class="opt-run"><div class="progress"><i style="width:${(o.progress || 0) * 100}%"></i></div><div class="opt-run-row"><span id="opt-status">${esc(o.label || '準備中…')}</span><span id="opt-time" class="mono">${optTimeText(o)}</span><button class="stop-btn" id="opt-cancel">${ICONS.stop}<span>停止搜尋</span></button>${tip('停止後會保留已完成的部分結果；標示「待複核」「未完成」的列尚未完成，不能當作最終建議。')}</div></div>`
      : ''
  }
  ${o.error ? `<p class="note warn-note">${esc(o.error)}</p>` : ''}
  ${o.stopped ? `<p class="note warn-note">已停止搜尋（${clockText(o.elapsed)}，完成 ${r.evaluations} 次試算）：以下是部分結果，「待複核」「未完成」的列不能當最終建議。</p>` : ''}
  ${
    r?.changed
      ? `<p class="note warn-note" id="opt-changed">搜尋之後改過${[r.changed.goals ? '目標' : '', r.changed.tolerance ? '膠量公差' : '', r.changed.gapTolerance ? '間隙公差' : '', r.changed.cycleLimit ? '週期上限' : '', r.changed.objective ? '排序' : ''].filter(Boolean).join('、')}（搜尋時：${esc(goalsText(sg))}、${band}${r.searched.cycleLimit > 0 ? `、週期 ≤ ${r.searched.cycleLimit} s` : ''}、${OBJECTIVE_NAMES[r.searched.objective]}優先）。判定與排序已改用現在的條件；各列的膠量和可行窗口仍是照原本條件找的，要找最適合現在條件的膠量請按「重新搜尋」。</p>`
      : ''
  }
  ${
    r
      ? `${
          best
            ? `<div class="opt-best ${best.pass ? 'pass' : 'fail'}"><b>${best.pass ? (r.changed ? '符合現在條件的結果' : '建議設定') : best.recheck ? '需要重新搜尋' : best.coarsePass ? '粗網格達標、尚未複核' : best.screenedOnly ? '目前領先（只完成篩選）' : '最接近的取捨'}</b><span>${geoText(best)}${doseText(best)} → 標稱 ${fmt(best.depositedMl, 3)} mL（${fmt(best.depositedMl * o.config.density, 3)} g，${fmt(best.volumeRatio, 2)}×）</span><span>${
                best.worst
                  ? `${band} 內：覆蓋 ≥ ${fmt(best.worst.coveredPercent, 1)}%、溢膠 ≤ ${fmt(best.worst.squeezeOutMm, 1)} mm（最遠 ${fmt(best.worst.squeezeOutMaxMm, 1)}）、膠層 ${thicknessText(best.worst.bondLineMm)} mm${best.worst.stalled === null ? '（壓到墊片）' : '（沒壓到墊片）'}、溫升 ≤ ${fmt(best.worst.rise, 2)} °C、壓合 ≤ ${pressTimeText(best.worst.pressTime)}`
                  : `標稱：覆蓋 ${fmt(best.coveredPercent, 1)}%、溢膠 ${fmt(best.squeezeOutMm, 1)} mm、膠層 ${thicknessText(best.bondLineMm)} mm${best.stalled === null ? '（壓到墊片）' : '（沒壓到墊片）'}、溫升 ${fmt(best.rise, 2)} °C、壓合 ${pressTimeText(best.pressTime)}`
              }；週期 ${fmt(best.cycle, 1)} s${best.standoffRaised > 0 ? `；針嘴離面由 ${fmt(best.settings.standoff - best.standoffRaised, 1)} 調高到 ${fmt(best.settings.standoff, 1)} mm（不碰膠）` : ''}${best.bead.speedRatio !== null || best.bead.drags ? `；${best.mode === 'point' ? '膠點' : '膠條'} ${beadCellX(best)}` : ''}</span>${
                best.fCovAtMin ? `<span class="warn">覆蓋在膠量範圍下限 ${fmt(r.dose[0], 2)}× 就已達標，真正的最少膠量可能更低：可把膠量範圍下限調低再搜尋。</span>` : ''
              }${best.pass && best.marginal ? `<span class="warn">${marginalNote(best)}</span>` : ''}${
                best.pass && !limited(S.goals.pressTime) && best.worst.pressTime > LONG_PRESS ? `<span class="warn">壓到墊片要 ${pressTimeText(best.worst.pressTime)}（間隙 ${thicknessText(best.gapMm)} mm、壓合 ${fmt(o.heat.pressKgf, 1)} kgf）：產線等不了這麼久的話，請填「壓合時間上限」再搜尋。</span>` : ''
              }${
                !(best.depositedMl > 1e-9)
                  ? `<span class="warn">這組設定不會有膠沉積到工件${best.mode !== 'point' && o.config.shutoffDistance > 0 ? `（提前關膠 ${o.config.shutoffDistance} mm 是否 ≥ 路徑長？）` : ''}；請先檢查路徑與收尾設定。</span>`
                  : best.pass || best.coarsePass || best.screenedOnly
                    ? ''
                    : best.recheck
                      ? `<span class="warn">標稱膠量符合現在的條件，但膠量漂移時合不合格沒有照現在的條件算過：請按「重新搜尋」。</span>`
                      : best.capFactor != null && (!best.reached || best.fCov === null || best.bandPoints?.some((p) => p.capped))
                        ? `<span class="warn">設備出膠不足：${capWhy(best)}時最多只鋪得出約 ${fmt(best.capFactor, 2)}× 需求，到不了需要的膠量（不是圖樣做不到）。請把「針嘴」改成「自動」或換粗一點、放寬移動速度範圍；也可先在設備頁用實測出膠量校正。</span>`
                        : best.verified && missText(best)
                          ? `<span class="warn">${missText(best)}：量產漂移（${band}）時會不達標${best.supportedTol != null && !r.changed?.goals ? `；這組的可行窗口 ${fmt(best.fCov, 2)}–${fmt(best.fOvf, 2)}× 最多約可承受 ±${fmt(best.supportedTol * 100, 0)}%` : ''}。${r.changed ? '這是照原本條件找的膠量，請按「重新搜尋」找符合現在條件的膠量。' : `可把公差改成設備和組裝實際的變動，或${advice([...missedLow(best.worst, S.goals), ...missedHigh(best.worst, S.goals)])}，或提高精細度找其他組合。`}</span>`
                          : r.changed?.goals
                            ? `<span class="warn">這組照原本條件找的膠量不符合現在的目標（${esc(missedAll(judge(best, S.goals))) || '公差內不穩'}）：請按「重新搜尋」。</span>`
                            : best.fCov !== null && best.fOvf !== null && best.fCov > best.fOvf
                              ? `<span class="warn">目標互相衝突：${lowSide(best)} 需要 ≥ ${fmt(best.fCov, 2)}× 膠量，但${highSide(best)} 只允許 ≤ ${fmt(best.fOvf, 2)}×。請${advice([...(best.highBy?.length ? best.highBy : ['overflow']), ...(best.lowBy?.length ? best.lowBy : ['coverage'])])}，或搜尋其他圖樣。</span>`
                              : best.fCov === null
                                ? `<span class="warn">在膠量範圍與設備限制內都達不到${lowSide(best)}：請提高膠量上限，或${advice(best.lowBy?.length ? best.lowBy : ['coverage'])}，或搜尋其他圖樣（單點、中心線難以鋪滿大熱源）。</span>`
                                : best.fOvf === null
                                  ? best.highBy?.length && !best.highBy.includes('overflow')
                                    ? `<span class="warn">膠量範圍下限（${fmt(r.dose[0], 2)}×）就已經達不到${highSide(best)}：請${advice(best.highBy)}，或降低膠量下限。</span>`
                                    : `<span class="warn">膠量範圍下限（${fmt(r.dose[0], 2)}×）的溢膠就已超過 ${sg.overflow} mm：${best.mode === 'pattern' ? '請加大邊界內縮、放寬溢膠上限或降低膠量下限' : best.mode === 'line' ? '直線可能比熱源長，請縮短直線、放寬溢膠上限或降低膠量下限' : '請確認點位、放寬溢膠上限或降低膠量下限'}。</span>`
                                  : `<span class="warn">可行窗口比公差（${now}）窄${best.supportedTol != null ? `（${fmt(best.fCov, 2)}–${fmt(best.fOvf, 2)}×，最多約可承受 ±${fmt(best.supportedTol * 100, 0)}%）` : ''}，或受設備、週期限制，量產漂移時可能超出目標。</span>`
              }</div>`
            : ''
        }
      <p class="opt-meta">${esc(o.describe)}　需求 ${fmt(r.required, 3)} mL　${esc(levelOf(r.level ?? 2).name)}：${r.plan?.geometries ?? '—'} 組幾何、試算 ${r.evaluations} 次${o.elapsed ? `、耗時 ${clockText(o.elapsed)}` : ''}${tip(`篩選與找窗口用 ${fmt(r.searchCell, 2)} mm 網格；前幾名與每種圖樣最好的一組以 ${fmt(r.verifyCell, 2)} mm 網格在${band} 內 ${r.band} 個點複核。加壓板：${PLATE_NAMES[r.plate]}。${r.nozzle === 'auto' || r.space?.varies.speed ? `每組幾何的${[r.nozzle === 'auto' ? '針嘴' : '', r.space?.varies.speed ? '移動速度' : ''].filter(Boolean).join('與')}是先算好再壓合的：在壓力（轉速）範圍內鋪得出 ${fmt(r.sizing?.lowFactor, 2)}–${fmt(r.sizing?.needFactor, 2)}× 需求、膠條最接近針嘴、週期不超過 ${fmt(r.cycleRef, 0)} s 參考。` : ''}`)}${r.sizing?.tooSlow ? `<small class="warn">${r.sizing.tooSlow} 組在速度範圍內走完路徑都超過 180 s，已略過</small>` : ''}${r.sizing?.limited ? `<small class="warn">${r.sizing.limited} 組在設備範圍內出不了需要的膠量</small>` : ''}</p>
      ${anyPass || o.stopped ? '' : '<p class="note warn-note">沒有設定在公差內同時達到所有目標；下表依差距排序。</p>'}
      <div class="opt-table"><table class="cmp opt"><thead><tr><th>#</th>${head('判定', '綠色「達標」＝在細網格、膠量與間隙公差內每個點都達到所有目標：覆蓋、溢膠、膠層壓到墊片，以及有填的溫升與壓合時間上限。綠框「邊緣達標」＝也達標，但最差溢膠離上限的距離在計算誤差之內，同一段膠量內排在穩健的後面。覆蓋那一側不分邊緣：（排序選「膠量最少」時）標稱膠量就是選在膠量少一個公差時剛好達到覆蓋目標，每組的最差覆蓋都貼在目標上。待複核＝粗網格窗口夠寬、尚未複核；未完成＝只篩選；窗口不足＝標稱達標但窗口比公差窄。滑到每格可看細節；每一種判定的白話說明在視窗最下方的「判定名詞解釋」。')}${head('路徑', '圖樣與幾何：間距、邊界內縮（mm）；針嘴與設定速度（自動選時每組不同）。')}${head('標稱膠量', '建議的膠量。排序選「膠量最少」時＝可行窗口左界 ÷ (1 − 膠量公差)；選「溫升最低」時＝窗口內溫升已降到底的最少膠量。小字為標稱間隙的需求倍數。', 'mL（×需求）')}${head('可行窗口', '左＝達到覆蓋目標（與溫升上限）的最少膠量，右＝溢膠不超過上限、膠層又壓得到墊片（且來得及）的最多膠量（需求倍數）。有間隙公差時，左界在間隙最大、右界在間隙最小的情況找。餘裕＝標稱膠量兩側離邊界還有多少，需 ≥ 膠量公差。', '×需求')}${head('膠量設定', '達到標稱膠量的壓力（或轉速）與移動速度；單點是開膠時間。滑到格子可看實際平均速度。')}${head('覆蓋', '上：標稱膠量的覆蓋。下：公差內最差的覆蓋，判定看這個。滑到格子可看每個點。', '%')}${head('溢出', `上：標稱膠量的溢出熱源距離。下：公差內最差的值。\n${OVERFLOW_TEXT}滑到格子可看最遠的一點。`, 'mm')}${head('膠層', '壓合結束時的膠層厚度。等於設定的間隙＝壓到墊片；比較厚表示保壓時間不夠或壓合力推不動，熱阻會變高，不算達標。', 'mm')}${head('溫升', '膠層這一段的溫升。上：標稱膠量。下：公差內最高的值。', '°C')}${head('夾氣', '標稱膠量壓合後的夾氣處數 / 面積。', '處 / mm²')}${head('壓合', '上板從接觸膠到壓到墊片所花的時間；沒壓到的列是停下來的時間。下：公差內最久的值。')}${head('週期', '點膠動作完成時間（含收尾，不含上下料）。', 's')}${head('膠條', '拉細倍率＝針嘴內孔截面 ÷ 膠條截面＝平均移動速度 ÷ 出膠速度；0.7–1.5 為良好。下方是針嘴內徑。滑到格子看說明。')}${head('', '套用會把參數與網格設成該列的結果，按「模擬壓合」可重現；請再實際在膠少／標稱／膠多各試一片。')}</tr></thead><tbody>
      ${rows
        .map(
          (x, i) =>
            `<tr class="${i === 0 && x.pass ? 'top' : ''}"><td>${i + 1}</td><td>${rowVerdict(x)}</td><td class="geo">${geoCell(x)}</td><td>${fmt(x.depositedMl, 3)}<small>${fmt(x.volumeRatio, 2)}×</small></td><td>${windowCell(x)}</td><td>${knobCell(x)}</td><td>${metricCell(x, 'coveredPercent')}</td><td>${metricCell(x, 'squeezeOutMm')}</td><td>${metricCell(x, 'bondLineMm')}</td><td>${metricCell(x, 'rise')}</td><td>${x.voidCount} / ${fmt(x.voidAreaMm2, 1)}</td><td>${metricCell(x, 'pressTime')}</td><td class="${x.cycleOk ? '' : 'warn'}">${fmt(x.cycle, 1)}</td><td>${beadRowCell(x)}</td><td class="row-actions"><button class="chip-btn" data-opt-apply="${i}">套用</button><button class="chip-btn" data-opt-save="${i}">存成情境</button></td></tr>`,
        )
        .join('')}
      </tbody></table></div>`
      : ''
  }
  ${verdictGlossaryHtml(S.optGlossaryOpen !== false)}`;
  // The glossary stays folded or open across the re-renders of a running search.
  $('#verdict-glossary').addEventListener('toggle', (e) => (S.optGlossaryOpen = e.target.open));
  bindGoals(body, renderOptimize);
}
$('#optimize-body').addEventListener('change', (e) => {
  const el = e.target;
  if (el.dataset.var) {
    // Search-variable ranges and path-type options.
    const vars = optVars();
    const spec = { ...vars[el.dataset.var] };
    if (el.dataset.bound) {
      if (el.value.trim() && !(Number(el.value) >= 0)) return toast('請輸入大於 0 的數值', 'error');
      spec[el.dataset.bound] = el.value.trim() ? Number(el.value) : null;
      if (spec.min != null && spec.max != null && spec.min > spec.max) [spec.min, spec.max] = [spec.max, spec.min];
    }
    if (el.dataset.option) {
      const set = new Set(spec.options);
      if (el.checked) set.add(el.dataset.option);
      else set.delete(el.dataset.option);
      if (!set.size) {
        toast('至少要選一種圖樣', 'error');
        return renderLater($('#optimize-body'), renderOptimize);
      }
      spec.options = SEARCH_PATTERNS.filter((t) => set.has(t));
    }
    S.optOptions = { ...S.optOptions, vars: { ...vars, [el.dataset.var]: spec } };
    store.set('tim-opt', JSON.stringify(S.optOptions));
    return renderLater($('#optimize-body'), renderOptimize);
  }
  if (el.dataset.tol) {
    // Shared with the tolerance check on the results card.
    if (!setTolerance(el)) return;
    return renderLater($('#optimize-body'), () => {
      renderOptimize();
      renderResults();
    });
  }
  const k = el.dataset.opt;
  if (!k) return;
  if (k === 'knob') {
    // Shared with the dose bar.
    S.dose = { ...S.dose, [el.dataset.kind === 'point' ? 'pointKnob' : 'knob']: el.value };
    persistDose();
    renderDose();
    requestCalibration();
    if (!S.optimize?.running) renderLater($('#optimize-body'), renderOptimize);
    return;
  }
  const o = { ...S.optOptions };
  if (k === 'nozzle' || k === 'standoff' || k === 'objective') o[k] = el.value;
  else if (k === 'cycleLimit') {
    if (!el.checkValidity()) return toast('請輸入欄位範圍內的數值', 'error');
    o.cycleLimit = el.value.trim() ? Number(el.value) : null;
  } else {
    if (!el.value.trim() || !el.checkValidity()) return toast('請輸入欄位範圍內的數值', 'error');
    const v = Number(el.value);
    if (k === 'dose0') o.dose = [v, o.dose[1]];
    if (k === 'dose1') o.dose = [o.dose[0], v];
  }
  S.optOptions = o;
  store.set('tim-opt', JSON.stringify(o));
  if (!S.optimize?.running) renderLater($('#optimize-body'), renderOptimize);
});
async function runOptimize() {
  const opt = S.optOptions;
  if (!(opt.dose[0] > 0 && opt.dose[1] > opt.dose[0])) return toast('膠量範圍需為 0 < 下限 < 上限', 'error');
  if (typeof Worker === 'undefined') return toast('此瀏覽器不支援背景計算，無法執行自動最佳化', 'error');
  const config = searchConfig();
  const heat = { ...S.heat };
  const pattern = { ...S.pattern };
  const level = levelOf(opt.level).level;
  const total = planSearch(config, heat, optSearchOptions(level)).geometries;
  if (total > 3000) return toast(`組合太多（${total} 組），請減少搜尋變數或縮小範圍`, 'error');
  const pool = createPool(POOL_SIZE);
  const state = { running: true, progress: 0, label: '準備中…', startedAt: performance.now(), estimate: estimateFor(level), raw: estimateFor(level, { raw: true }), pool, partial: null };
  S.optimize = state;
  renderOptimize();
  const timer = setInterval(updateOptRunning, 1000);
  const meta = () => ({ config, heat, pattern, describe: describe(config, heat), elapsed: (performance.now() - state.startedAt) / 1000 });
  try {
    const result = await optimizeSettings(config, heat, {
      ...optSearchOptions(level),
      goals: { ...S.goals },
      evaluate: (task) => pool.run('evaluate', task),
      onProgress: (progress, label) => {
        state.progress = progress;
        state.label = label;
        updateOptRunning();
      },
      onPartial: (partial) => (state.partial = partial),
    });
    S.optimize = { result, ...meta() };
    learnSpeed(state.raw, S.optimize.elapsed);
  } catch (e) {
    const stopped = e.message === '已取消';
    S.optimize = stopped && state.partial ? { result: state.partial, stopped: true, ...meta() } : { error: stopped ? '已停止搜尋；還沒有完成任何一組，沒有結果可顯示。' : e.message };
  } finally {
    clearInterval(timer);
    pool.close();
  }
  if ($('#optimize-dialog').open) renderOptimize();
  else if (S.optimize.result) toast(S.optimize.stopped ? '自動最佳化已停止，部分結果在「自動最佳化」中' : '自動最佳化完成，結果在「自動最佳化」中', 'ok');
}
/** Settings of one result row: its path type and geometry, the tuned drive and motion, the grid it used. */
function candidateEntry(x) {
  const o = S.optimize;
  const r = o.result;
  const mode = x.mode || o.config.mode;
  const config = { ...o.config, ...x.settings, mode };
  let pattern = { ...o.pattern };
  if (mode === 'pattern') {
    const geo = { pattern: x.pattern ?? pattern.pattern, spacing: x.spacing ?? pattern.spacing, edgeInset: x.edgeInset ?? pattern.edgeInset, spiralDirection: x.spiralDirection ?? pattern.spiralDirection };
    pattern = { ...pattern, ...geo };
    config.pathSettings = { ...o.config.pathSettings, ...geo };
  } else delete config.pathSettings;
  // A dot that replaced another path type was searched at the heat-source centre.
  if (mode === 'point' && o.config.mode !== 'point') {
    config.offsetX = o.heat.offsetX ?? 0;
    config.offsetY = o.heat.offsetY ?? 0;
  }
  const metrics = Object.fromEntries(METRIC_KEYS.map((k) => [k, x[k]]));
  // The grid the row was computed on, so that "模擬壓合" reproduces it.
  const heat = { ...o.heat, cellSize: x.verified ? r.verifyCell : r.searchCell };
  return { config, heat, pattern, metrics, source: x.verified ? `自動最佳化・${levelOf(r.level ?? 2).name}（已複核${x.marginal ? '、邊緣達標' : ''}）` : o.stopped ? '自動最佳化（未完成）' : '自動最佳化（粗網格）' };
}
const rowSummary = (x) =>
  [
    x.mode === 'pattern' ? `${PATTERN_NAMES[x.pattern] || ''}${x.type === 'spiral' ? `（${DIRECTION_LABEL[x.spiralDirection]}）` : ''}` : x.mode === 'point' ? '單點' : '直線',
    x.spacing != null && x.mode === 'pattern' && (x.type === 'serpentine' || x.type === 'spiral') ? `間距 ${x.spacing} mm` : '',
    x.mode === 'pattern' ? `內縮 ${x.edgeInset} mm` : '',
    `針嘴 ${needleLabel(x.diameter)}`,
    x.mode !== 'point' && x.settings?.speed ? `${fmt(x.settings.speed, x.settings.speed < 10 ? 1 : 0)} mm/s` : '',
    x.standoffRaised > 0 ? `針嘴離面調高到 ${fmt(x.settings.standoff, 1)} mm（+${fmt(x.standoffRaised, 0)}）` : '',
  ]
    .filter(Boolean)
    .join('、');
$('#optimize-body').addEventListener('click', (e) => {
  const el = e.target.closest('button');
  if (!el) return;
  if (el.dataset.level) {
    S.optOptions = { ...S.optOptions, level: Number(el.dataset.level) };
    store.set('tim-opt', JSON.stringify(S.optOptions));
    return renderOptimize();
  }
  if (el.dataset.var && el.dataset.search !== undefined) {
    const vars = optVars();
    S.optOptions = { ...S.optOptions, vars: { ...vars, [el.dataset.var]: { ...vars[el.dataset.var], search: el.dataset.search === '1' } } };
    store.set('tim-opt', JSON.stringify(S.optOptions));
    return renderOptimize();
  }
  if (el.id === 'opt-run') return runOptimize();
  if (el.id === 'opt-cancel') {
    el.disabled = true;
    return S.optimize?.pool?.close();
  }
  // The rows as they are shown: judged and ordered by the current goals.
  const rows = optResult()?.candidates || [];
  if (el.dataset.optSave !== undefined) return addScenario(candidateEntry(rows[Number(el.dataset.optSave)]));
  if (el.dataset.optApply !== undefined) {
    const x = rows[Number(el.dataset.optApply)];
    const r = S.optimize.result;
    const entry = candidateEntry(x);
    const gridChanged = entry.heat.cellSize !== S.heat.cellSize;
    S.heat = { ...entry.heat };
    S.pattern = entry.pattern;
    if (tryRecompute({ ...S.config, ...entry.config })) {
      $('#optimize-dialog').close();
      markPressStale();
      const motion = motionOf(entry.config.mode);
      const k = x.knobInfo || r.knob;
      toast(`已套用：${rowSummary(x)}、${k.id === 'drive' ? `${k.label} ${fmt(x.knobValue, 0)} ${k.unit}、` : ''}${motion.label} ${fmt(x.settings[motion.key], motion.digits)} ${motion.unit}${gridChanged ? `；網格設為 ${entry.heat.cellSize} mm（與這列結果相同）` : ''}`, 'ok');
    }
  }
});
