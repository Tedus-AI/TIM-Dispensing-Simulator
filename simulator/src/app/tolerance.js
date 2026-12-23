// Tolerance fields and the three-case tolerance check of the results column.
import { TOLERANCE_VERSION } from '../settings-check.js';
import { defaultGapTolerance, doseToleranceOf, judgeTolerance, scaledRun, toleranceCases, toleranceRow, toleranceVerdict } from '../tolerance.js';
import { ICONS } from '../ui/template.js';
import { goalsText, missedAll, pressTimeText, thicknessText } from '../ui/verdicts.js';
import { beginBusy, busyProgress, endBusy, esc, fmt, tip, toast } from './dom.js';
import { store } from './storage.js';
import { renderResults } from './results.js';
import { S } from './state.js';
import { CANCELLED, createPool, POOL_SIZE } from './worker.js';

// Worst case over the dose and gap tolerances: three squeezes (nominal, lean, rich) on a small worker pool.
// The two tolerances are one pair for this check and for the optimiser; an empty field is automatic.
export const tolDose = (architecture = S.config.architecture) => S.tol.dose ?? doseToleranceOf(architecture);
export const tolGap = (gap = S.heat.gap) => S.tol.gap ?? defaultGapTolerance(gap);
export const pctText = (share) => String(Math.round(share * 1000) / 10);
export const mmText = (mm) => String(Math.round(mm * 1000) / 1000);
/** "膠量 ±10%、間隙 ±0.05 mm"; a gap tolerance of 0 is left out. */
export const spreadText = (dose, gap) => `膠量 ±${pctText(dose)}%${gap > 0 ? `、間隙 ±${mmText(gap)} mm` : ''}`;
const DOSE_TOL_NOTE = `量產時每次出膠量的正常漂移。留空＝依設備自動：氣壓時間式 ±${pctText(doseToleranceOf('R75'))}%（膠溫、膠齡、膠筒剩餘量都會影響），螺桿式 P300 ±${pctText(doseToleranceOf('P300'))}%。這兩個數字是 AI 初估，有實測秤重的話請填自己的值。`;
const GAP_TOL_NOTE = '墊片、凸台與平面度的公差疊加。留空＝間隙的 10%；填 0＝不計間隙變動。';
export const toleranceFields = ({ off = '', tips = true } = {}) =>
  `<label>膠量 ±${tips ? tip(DOSE_TOL_NOTE) : ''} <input type="number" data-tol="dose" value="${S.tol.dose === null ? '' : pctText(S.tol.dose)}" placeholder="${pctText(doseToleranceOf(S.config.architecture))}" min="0" max="40" step="any" aria-label="膠量公差" ${off}> %</label><label>間隙 ±${tips ? tip(GAP_TOL_NOTE) : ''} <input type="number" data-tol="gap" value="${S.tol.gap ?? ''}" placeholder="${mmText(defaultGapTolerance(S.heat.gap))}" min="0" max="5" step="any" aria-label="間隙公差" ${off}> mm</label>`;
/** Take a tolerance field over; false when its value is not usable (the field gets its old value back). */
export function setTolerance(el) {
  const key = el.dataset.tol;
  const text = el.value.trim();
  const v = Number(text);
  if (!el.validity.valid || (text && !(v >= 0 && v <= (key === 'dose' ? 40 : 5)))) {
    toast(`${key === 'dose' ? '膠量公差需介於 0 與 40%' : '間隙公差需介於 0 與 5 mm'}；留空為自動`, 'error');
    el.value = S.tol[key] === null ? '' : key === 'dose' ? pctText(S.tol.dose) : S.tol.gap;
    return false;
  }
  S.tol = { ...S.tol, [key]: text ? (key === 'dose' ? v / 100 : v) : null };
  store.set('tim-tol', JSON.stringify({ ...S.tol, version: TOLERANCE_VERSION }));
  if (S.tolCheck) S.tolCheck.stale = true;
  return true;
}
/** The last check against the goals as they are now: the three squeezes do not depend on the goals. */
export function toleranceView() {
  const t = S.tolCheck;
  if (!t || t.stale) return null;
  const rows = judgeTolerance(t.rows, S.goals);
  return { settings: t.settings, goals: S.goals, rows, verdict: toleranceVerdict(rows) };
}
export function toleranceHtml() {
  const t = toleranceView();
  const head = `<div class="tol-head"><b>公差檢查${tip(`量產時膠量和間隙都會變動，兩者一起決定需要的膠量（熱源面積 × 間隙）：\n・膠少・間隙大：覆蓋最差、膠層最厚，熱阻最高；\n・膠多・間隙小：溢膠最多，也最難壓到墊片。\n這裡用目前的點膠設定，把每一段的膠量同比例增減（點膠機流量漂移），在三種間隙各壓一次，和目標（${goalsText(S.goals)}，可在「情境比較」或「自動最佳化」修改）比較。\n目前以${spreadText(tolDose(), tolGap())} 檢查；這兩個公差和「自動最佳化」共用。\n膠量：${DOSE_TOL_NOTE}\n間隙：${GAP_TOL_NOTE}`)}</b><button class="chip-btn" id="tol-run">${ICONS.ruler}${t ? '重新檢查' : '檢查'}</button></div><div class="tol-inputs">${toleranceFields({ tips: false })}</div>`;
  if (!t) return `<div class="tol-box">${head}${S.tolCheck?.stale ? '<p class="note">設定已變更，請重新檢查。</p>' : ''}</div>`;
  const v = t.verdict;
  const cell = (ok, text, note = '') => `<td class="${ok ? '' : 'bad'}" ${note ? `data-tip="${esc(note)}" tabindex="0"` : ''}>${text}</td>`;
  const seatNote = (r) => (r.seated ? `壓到墊片，花 ${pressTimeText(r.pressTime)}` : r.stalled === 'yield' ? '壓不到墊片：降伏應力撐住了壓合力' : '保壓時間內還沒壓到墊片');
  const rows = t.rows
    .map(
      (r) =>
        `<tr><th scope="row">${r.label}<small>${pctText(r.dose)}%・${thicknessText(r.gap)} mm</small></th>${cell(r.short <= 1e-9, fmt(r.coveredPercent, 1))}${cell(r.over <= 1e-9, fmt(r.squeezeOutMm, 1), `95% 的溢膠邊緣在 ${fmt(r.squeezeOutMm, 2)} mm 以內（判定用），最遠的一點 ${fmt(r.squeezeOutMaxMm, 2)} mm`)}<td class="${r.voidCount ? 'warn' : ''}">${r.voidCount}</td>${cell(r.seated && r.slow <= 1e-9, thicknessText(r.bondLineMm), seatNote(r))}${cell(r.hot <= 1e-9, fmt(r.rise, 2))}</tr>`,
    )
    .join('');
  const nominal = t.rows[0];
  const verdict = v.pass ? '<span class="ok-badge">公差內都達標</span>' : `<span class="no-badge">${esc(missedAll(v))}</span>`;
  const more = nominal.rise > 0 && Number.isFinite(v.rise) ? `，+${fmt((v.rise / nominal.rise - 1) * 100, 0)}%` : '';
  return `<div class="tol-box">${head}<table class="tol"><thead><tr><th></th><th>覆蓋<small>%</small></th><th>溢出<small>mm</small></th><th>夾氣<small>處</small></th><th>膠層<small>mm</small></th><th>溫升<small>°C</small></th></tr></thead><tbody>${rows}</tbody></table><p class="tol-verdict">${verdict}<span>溫升最高 ${fmt(v.rise, 2)} °C（標稱 ${fmt(nominal.rise, 2)} °C${more}）</span></p></div>`;
}
export async function runTolerance() {
  if (S.busy) return;
  if (typeof Worker === 'undefined') return toast('此瀏覽器不支援背景計算，無法執行公差檢查', 'error');
  const heat = { ...S.heat };
  const run = S.run;
  const settings = { dose: tolDose(), gap: tolGap() };
  const cases = toleranceCases(heat.gap, settings);
  const pool = createPool(Math.min(3, POOL_SIZE));
  let done = 0;
  beginBusy('公差檢查：三種膠量與間隙各壓一次…', { cancel: () => pool.close() });
  try {
    const results = await Promise.all(
      cases.map((c) =>
        pool.run('compress', { run: scaledRun(run, c.dose), heat: { ...heat, gap: c.gap }, frames: 0 }).then((r) => {
          busyProgress(++done / cases.length, `公差檢查 ${done} / ${cases.length}`);
          return r;
        }),
      ),
    );
    if (run !== S.run || JSON.stringify(heat) !== JSON.stringify(S.heat)) return toast('計算期間設定已變更，請重新檢查');
    const rows = cases.map((c, i) => toleranceRow(c, results[i], S.goals));
    S.tolCheck = { rows, settings, stale: false };
    renderResults();
    const v = toleranceVerdict(rows);
    toast(`${v.pass ? '公差內都達標' : `公差內有未達標的情況（${missedAll(v)}）`}：覆蓋最低 ${fmt(v.coverage, 1)}%、溢膠最多 ${fmt(v.overflow, 1)} mm`, v.pass ? 'ok' : 'error');
  } catch (e) {
    if (e.message !== CANCELLED) toast(`公差檢查失敗：${e.message}`, 'error');
    else toast('已取消公差檢查');
  } finally {
    pool.close();
    endBusy();
  }
}
