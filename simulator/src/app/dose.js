// The dose row above the tabs: need, target, and tuning the machine to the target.
import { MATERIALS } from '../materials.js';
import { needleLabel } from '../optimize.js';
import { driveOf } from '../tuning.js';
import { $, beginBusy, clean, endBusy, fmt, toast } from './dom.js';
import { store } from './storage.js';
import { renderOptimize } from './optimizer.js';
import { tryRecompute } from './run.js';
import { S } from './state.js';
import { CANCELLED, compute, resetWorker } from './worker.js';

// Pinned above the tabs: the material requirement of the heat source, the current dose, a target in
// × requirement, mL or g, and the setting that reaches it (the drive first, as on the line, or the motion).
const heatArea = (h = S.heat) => (h.shape === 'circle' ? (Math.PI * h.width ** 2) / 4 : h.width * h.depth);
export const requiredMl = (h = S.heat) => (heatArea(h) * h.gap) / 1000;
const DOSE_UNIT_TEXT = { factor: '× 需求', ml: 'mL', g: 'g' };
export const knobFor = (mode = S.config.mode) => (mode === 'point' ? S.dose.pointKnob : S.dose.knob);
export const motionOf = (mode = S.config.mode) => (mode === 'point' ? { key: 'gateDuration', label: '開膠時間', unit: 's', digits: 3 } : { key: 'speed', label: '移動速度', unit: 'mm/s', digits: 1 });
/** Dose-knob choices for a path mode, the mode's default first. */
export function knobChoices(mode = S.config.mode) {
  const drive = driveOf(S.config);
  const short = drive.key === 'rpm' ? '轉速' : '壓力';
  if (mode === 'point')
    return [
      ['motion', `調開膠時間（${short}不變）`],
      ['drive', `調${short}（到極限才改開膠時間）`],
    ];
  return [
    ['drive', `調${short}（到極限才改速度）`],
    ['motion', `調移動速度（${short}不變）`],
  ];
}
export function doseTargetMl() {
  const d = S.dose;
  return d.unit === 'ml' ? d.value : d.unit === 'g' ? d.value / S.config.density : requiredMl() * d.value;
}
export function persistDose() {
  store.set('tim-dose', JSON.stringify(S.dose));
}
export function renderDose() {
  if (!S.run) return;
  const required = requiredMl();
  const dep = S.run.summary.deposited;
  const ratio = required > 0 ? dep / required : 0;
  const target = doseTargetMl();
  const density = S.config.density;
  $('.dose').style.setProperty('--glue', `#${MATERIALS[S.config.material].color.toString(16).padStart(6, '0')}`);
  $('#dose-req').textContent = `需求 ${fmt(required, 3)} mL`;
  $('#dose-now').innerHTML = `${fmt(dep, 3)}<small>mL · ${fmt(dep * density, 3)} g</small>`;
  $('#dose-ratio').textContent = `${fmt(ratio, 2)}×`;
  $('#dose-meter').className = `dose-meter ${ratio < 1 ? 'low' : ratio > 1.6 ? 'high' : 'ok'}`;
  $('#dose-fill').style.setProperty('--w', `${Math.min(100, (ratio / 2) * 100)}%`);
  const input = $('#dose-value');
  if (document.activeElement !== input) input.value = String(clean(S.dose.value));
  $('#dose-unit').value = S.dose.unit;
  const eq = [S.dose.unit !== 'factor' && required > 0 ? `${fmt(target / required, 2)}×` : '', S.dose.unit !== 'ml' ? `${fmt(target, 3)} mL` : '', S.dose.unit !== 'g' ? `${fmt(target * density, 3)} g` : ''].filter(Boolean);
  $('#dose-eq').textContent = `= ${eq.join(' · ')}`;
  const knob = $('#dose-knob');
  knob.innerHTML = knobChoices()
    .map(([v, t]) => `<option value="${v}" ${v === knobFor() ? 'selected' : ''}>${t}</option>`)
    .join('');
  knob.title = knob.selectedOptions[0]?.textContent || '';
}
$('#dose-value').addEventListener('change', (e) => {
  const el = e.target;
  if (!el.value.trim() || !el.checkValidity() || !(Number(el.value) > 0)) {
    toast('請輸入大於 0 的目標膠量', 'error');
    return renderDose();
  }
  S.dose = { ...S.dose, value: Number(el.value) };
  persistDose();
  renderDose();
});
$('#dose-unit').addEventListener('change', (e) => {
  // Keep the same amount of material, expressed in the new unit.
  const ml = doseTargetMl();
  const unit = e.target.value;
  const value = unit === 'ml' ? ml : unit === 'g' ? ml * S.config.density : ml / Math.max(1e-12, requiredMl());
  S.dose = { ...S.dose, unit, value: Number(value.toPrecision(4)) };
  persistDose();
  renderDose();
});
$('#dose-knob').addEventListener('change', (e) => {
  S.dose = { ...S.dose, [S.config.mode === 'point' ? 'pointKnob' : 'knob']: e.target.value };
  persistDose();
  renderDose();
  if ($('#optimize-dialog').open && !S.optimize?.running) renderOptimize();
});
$('#dose-apply').addEventListener('click', () => applyDose());
/** What the dose change did, in the words of the line: drive value, motion fallback, result vs target. */
function doseMessage(t, before, target) {
  const drive = driveOf(before);
  const motion = motionOf(before.mode);
  const dv = (cfg) => `${fmt(cfg[drive.key], 0)} ${drive.unit}`;
  const mv = (cfg) => `${fmt(cfg[motion.key], motion.digits)} ${motion.unit}`;
  const result = `沉積 ${fmt(S.run.summary.deposited, 3)} mL（目標 ${fmt(target, 3)}）`;
  if (!t.reached && !(t.deposited > 1e-9)) return `這組設定不會有膠沉積到工件${before.mode !== 'point' && before.shutoffDistance > 0 ? `（提前關膠 ${before.shutoffDistance} mm 是否 ≥ 路徑長？）` : ''}，請先檢查路徑與收尾設定`;
  if (!t.reached && t.suggest)
    return `已達設備限制（${needleLabel(before.diameter)}），最接近 ${result}。改用 ${needleLabel(t.suggest.diameter)} 針頭（設備頁「針頭規格」選 ${needleLabel(t.suggest.diameter)}，內徑 ${t.suggest.diameter} mm）在目前速度就能達到；也可用自動最佳化一起選針嘴與速度`;
  if (!t.reached) return `已達設備限制，最接近 ${result}；請換針嘴、圖樣或調整目標`;
  if (t.key === drive.key) return `已將${drive.label}調為 ${dv(t.config)}（${motion.label}不變），${result}`;
  if (t.fallback) {
    const way = motion.key === 'speed' ? (t.config.speed < before.speed ? '降速' : '提速') : '改開膠時間';
    return `${drive.label}已到${t.config[drive.key] >= drive.hi ? '上限' : '下限'} ${dv(t.config)}，改調${motion.label}：${mv(before)} → ${mv(t.config)}（已${way}），${result}`;
  }
  return `已將${motion.label}調為 ${mv(t.config)}（${drive.label}不變），${result}`;
}
async function applyDose() {
  if (S.busy) return;
  const target = doseTargetMl();
  if (!(target > 0)) return toast('熱源需求為 0，請改用 mL 或 g 作為目標', 'error');
  const before = S.config;
  const run = S.run;
  const button = $('#dose-apply');
  beginBusy('反推膠量設定…', { cancel: () => resetWorker(new Error(CANCELLED)) });
  button.textContent = '計算中…';
  try {
    const t = await compute('tune', { config: before, target, knob: knobFor(before.mode) });
    if (run !== S.run) return toast('計算期間設定已變更，請再按一次「套用」');
    if (tryRecompute(t.config)) toast(doseMessage(t, before, target), t.reached ? 'ok' : 'error');
  } catch (e) {
    if (e.message !== CANCELLED) toast(e.message, 'error');
  } finally {
    endBusy();
    button.textContent = '套用';
  }
}
