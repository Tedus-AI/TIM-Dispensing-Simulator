// Goal fields and verdict badges shared by the results, the scenarios and the optimiser.
import { MATERIALS } from '../materials.js';
import { judge } from '../optimize.js';
import { plateOf } from '../overflow.js';
import { PATTERN_NAMES } from '../ui/template.js';
import { missedAll, OVERFLOW_TEXT, PLATE_NAMES, thicknessText } from '../ui/verdicts.js';
import { esc, fmt, tip, toast } from './dom.js';
import { store } from './storage.js';
import { renderResults } from './results.js';
import { S } from './state.js';

// Goals (goals.js): coverage, overflow and the plate on the spacer always; rise and press time when set. The
// least material wins among the results that meet them (ranking in optimize.js).
export const goalControls = () => {
  const g = S.goals;
  const field = (key, label, unit, attrs, note = '') => `<label>${label}${note ? tip(note) : ''} <input type="number" data-goal="${key}" value="${esc(g[key] ?? '')}" step="any" ${attrs}> ${unit}</label>`;
  return `<div class="goal-controls">${field('coverage', '覆蓋率目標', '%', 'min="50" max="100"')}${field('overflow', '溢膠上限', 'mm', 'min="0" max="50"', OVERFLOW_TEXT)}${field('rise', '溫升上限', '°C', 'min="0.01" max="1000" placeholder="不限"', '膠層這一段的溫升（膠層厚度、覆蓋與接觸熱阻，乘上元件功耗），不含散熱器與環境。留空＝不限。')}${field('pressTime', '壓合時間上限', 's', 'min="1" max="86400" placeholder="不限"', '上板從接觸膠到碰到墊片所花的時間。間隙越薄、膠越多，最後一段越慢，可能要好幾個小時。留空＝不限。\n和壓合頁的「保壓時間上限」不同：那個是壓到時間就停，膠層會停在比較厚的地方；這裡是只接受來得及壓到墊片的設定。')}${goalsTip()}</div>`;
};
export const goalsTip = () => tip('達標＝覆蓋 ≥ 目標、溢膠 ≤ 上限、膠層壓到墊片（等於設定的間隙），有填溫升與壓合時間上限時也要符合。改了目標，所有判定會立刻重算。\n達標者膠量越少排越前；未達標者依差距排序：覆蓋差 5% 約等於溢膠多 1 mm，也約等於膠層、溫升或壓合時間超出 20%。');
const UNKNOWN_SEAT_NOTE = '這個情境是舊版存的，沒有記錄膠層有沒有壓到墊片，也無法從溫升反推，所以不能算達標。請「載入」後再存一次。';
export function verdict(m) {
  const j = judge(m, S.goals);
  if (j.pass) return '<span class="ok-badge">達標</span>';
  const note = j.unknown
    ? UNKNOWN_SEAT_NOTE
    : j.seated
      ? ''
      : `膠層停在 ${thicknessText(m.bondLineMm)} mm，沒有壓到墊片（間隙 ${thicknessText(m.gapMm)} mm）：${m.stalled === 'time' ? '保壓時間不夠' : '壓合力推不動，降伏應力撐住了'}。`;
  return `<span class="no-badge" ${note ? `tabindex="0" data-tip="${esc(note)}"` : ''}>${esc(missedAll(j))}</span>`;
}
/**
 * Re-render part of the page after a field in it changed, without taking the place away: it waits until the
 * browser has moved the focus on and a click in progress has reached its button (replacing the button under the
 * pointer would lose the click), then gives scroll position and focus back.
 */
let pointerIsDown = false;
document.addEventListener('pointerdown', () => (pointerIsDown = true), true);
for (const type of ['pointerup', 'pointercancel']) document.addEventListener(type, () => (pointerIsDown = false), true);
const sameField = (root, el) => {
  if (el.id) return () => document.getElementById(el.id);
  const data = [...el.attributes].filter((a) => a.name.startsWith('data-') && a.name !== 'data-tip').map((a) => `[${a.name}="${CSS.escape(a.value)}"]`);
  const kind = el.tagName.toLowerCase() + data.join('');
  const at = [...root.querySelectorAll(kind)].indexOf(el);
  return () => root.querySelectorAll(kind)[at];
};
export function renderLater(root, render) {
  const go = () => {
    const active = root.contains(document.activeElement) ? document.activeElement : null;
    const same = active && active !== root ? sameField(root, active) : null;
    const scrollers = [];
    for (let el = root; el; el = el.parentElement) if (el.scrollTop || el.scrollLeft) scrollers.push([el, el.scrollTop, el.scrollLeft]);
    render();
    for (const [el, top, left] of scrollers) Object.assign(el, { scrollTop: top, scrollLeft: left });
    if (same && !active.isConnected) same()?.focus({ preventScroll: true });
  };
  if (pointerIsDown) document.addEventListener('pointerup', () => setTimeout(go), { once: true });
  else setTimeout(go);
}
export function bindGoals(root, rerender) {
  root.querySelectorAll('[data-goal]').forEach(
    (el) =>
      (el.onchange = () => {
        const key = el.dataset.goal;
        const text = el.value.trim();
        const optional = key === 'rise' || key === 'pressTime';
        if (!el.checkValidity() || (!text && !optional)) {
          toast('請輸入欄位範圍內的數值；已改回原本的目標', 'error');
          el.value = S.goals[key] ?? '';
          return;
        }
        S.goals = { ...S.goals, [key]: text ? Number(text) : null };
        store.set('tim-goals', JSON.stringify(S.goals));
        renderLater(root, () => {
          rerender();
          // The results card and the tolerance check are judged against the same goals.
          renderResults();
        });
      }),
  );
}
const PITCHED = ['serpentine', 'spiral'];
export function settingsText(x) {
  const c = x.config;
  const p = x.pattern;
  const drive = c.architecture === 'P300' ? `${fmt(c.rpm, 0)} rpm` : `${fmt(c.pressure, 0)} psi`;
  const path =
    c.mode === 'pattern'
      ? `${PATTERN_NAMES[p.pattern]}${PITCHED.includes(p.pattern) ? ` 間距 ${p.spacing}` : ''} 內縮 ${p.edgeInset}`
      : c.mode === 'point'
        ? `單點 ${fmt(c.gateDuration, 3)} s`
        : `直線 ${c.lineLength} mm`;
  return `${MATERIALS[c.material].name} · ${drive} · Ø${c.diameter} · ${c.mode === 'point' ? '' : `${fmt(c.speed, 1)} mm/s · a ${c.acceleration} · `}${path} · 針距 ${c.standoff} · 間隙 ${x.heat.gap} · ${x.heat.pressKgf} kgf · ${PLATE_NAMES[plateOf(x.heat)]}`;
}
/** Second line under an overflow value: the farthest point, or what an old scenario's value stands for. */
export const farthestText = (m) =>
  Number.isFinite(m.squeezeOutMaxMm) ? `<small class="far">最遠 ${fmt(m.squeezeOutMaxMm, 1)}</small>` : `<small class="far warn" tabindex="0" data-tip="這個情境是舊版存的，溢膠記的是最遠一格的距離，會比現在的算法（95% 的溢膠邊緣以內）大一點。要照新算法比較，請「載入」後再存一次。">舊算法</small>`;
