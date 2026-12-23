// The dose row above the tabs: the requirement, the dose laid, and tuning the machine to a typed dose.
import { MATERIALS } from '../materials.js';
import { needleLabel } from '../optimize.js';
import { requirementMl } from '../recipes.js';
import { driveOf } from '../tuning.js';
import { $, BAR, beginBusy, endBusy, fmt, toast } from './dom.js';
import { store } from './storage.js';
import { renderOptimize } from './optimizer.js';
import { tryRecompute } from './run.js';
import { S } from './state.js';
import { CANCELLED, compute, resetWorker } from './worker.js';

export const requiredMl = (h = S.heat) => requirementMl(h);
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
const DIGITS = { factor: 2, ml: 3, g: 3 };
/** An amount in mL expressed in the unit of the dose field. */
const inUnit = (ml, unit = S.dose.unit) => (unit === 'ml' ? ml : unit === 'g' ? ml * S.config.density : ml / Math.max(1e-12, requiredMl()));
const inMl = (value, unit = S.dose.unit) => (unit === 'ml' ? value : unit === 'g' ? value / S.config.density : requiredMl() * value);
/** The dose last asked for, mL. */
export const doseTargetMl = () => inMl(S.dose.value);
/** Take an amount over as the one asked for, in the unit the field shows. */
export function askDose(ml) {
  if (!(ml > 0)) return;
  S.dose = { ...S.dose, value: Number(inUnit(ml).toPrecision(4)) };
  persistDose();
  renderDose();
}
export function persistDose() {
  store.set('tim-dose', JSON.stringify(S.dose));
}
const unitText = () => ({ factor: '×', ml: ' mL', g: ' g' })[S.dose.unit];
const shown = () => inUnit(S.run.summary.deposited).toFixed(DIGITS[S.dose.unit]);
export function renderDose() {
  if (!S.run) return;
  const required = requiredMl();
  const dep = S.run.summary.deposited;
  const ratio = required > 0 ? dep / required : 0;
  const { unit } = S.dose;
  $('.dose').style.setProperty('--glue', `#${MATERIALS[S.config.material].color.toString(16).padStart(6, '0')}`);
  $('#dose-req').textContent = `需求 ${fmt(required, required < 0.1 ? 4 : 3)} mL`;
  const input = $('#dose-value');
  if (document.activeElement !== input) input.value = shown();
  $('#dose-unit').value = unit;
  $('#dose-eq').textContent = unit === 'factor' ? `${fmt(dep, dep < 0.1 ? 4 : 3)} mL` : `${fmt(ratio, 2)}× 需求`;
  $('.dose').dataset.level = ratio < 1 ? 'low' : ratio > 1.6 ? 'high' : 'ok';
  const drive = driveOf(S.config);
  const point = S.config.mode === 'point';
  const byMotion = knobFor() === 'motion';
  $('#dose-auto').checked = S.dose.auto;
  $('#dose-auto-text').textContent = `換圖樣時自動調${byMotion ? motionOf().label : drive.key === 'rpm' ? '轉速' : '壓力'}，維持這個膠量`;
  const value = S.config[drive.key];
  const bar = drive.key === 'pressure' && S.pressureUnit === 'bar';
  $('#dose-drive').innerHTML = `目前${drive.key === 'rpm' ? '轉速' : '壓力'} <b>${bar ? fmt(value * BAR, 2) : fmt(value, 1)}</b> ${bar ? 'bar' : drive.unit}，上限 ${bar ? fmt(drive.hi * BAR, 1) : fmt(drive.hi, 0)}${value >= drive.hi - 1e-9 ? '（已到上限）' : ''}`;
  const knob = $('#dose-knob');
  knob.innerHTML = knobChoices()
    .map(([v, t]) => `<option value="${v}" ${v === knobFor() ? 'selected' : ''}>${t}</option>`)
    .join('');
  knob.title = point ? '改膠量時調哪一個設定（單點）' : '改膠量時調哪一個設定';
  // The dose moved away from the one last asked for (a new gap or heat source, a hand-set pressure): one click back.
  const target = doseTargetMl();
  const off = target > 0 && Math.abs(dep / target - 1) > 0.03;
  const back = $('#dose-back');
  back.hidden = !off;
  if (off) back.textContent = `調回 ${fmt(S.dose.value, DIGITS[unit])}${unitText()}`;
}
$('#dose-value').addEventListener('change', (e) => {
  const el = e.target;
  if (!el.value.trim() || !el.checkValidity() || !(Number(el.value) > 0)) {
    toast('請輸入大於 0 的膠量', 'error');
    el.value = shown();
    return;
  }
  if (el.value === shown()) return;
  S.dose = { ...S.dose, value: Number(el.value) };
  persistDose();
  applyDose();
});
$('#dose-value').addEventListener('blur', () => renderDose());
$('#dose-unit').addEventListener('change', (e) => {
  // Keep the same amount of material, expressed in the new unit.
  const ml = doseTargetMl();
  const unit = e.target.value;
  S.dose = { ...S.dose, unit, value: Number(inUnit(ml, unit).toPrecision(4)) };
  persistDose();
  renderDose();
});
$('#dose-knob').addEventListener('change', (e) => {
  S.dose = { ...S.dose, [S.config.mode === 'point' ? 'pointKnob' : 'knob']: e.target.value };
  persistDose();
  renderDose();
  if ($('#optimize-dialog').open && !S.optimize?.running) renderOptimize();
});
$('#dose-auto').addEventListener('change', (e) => {
  S.dose = { ...S.dose, auto: e.target.checked };
  persistDose();
});
$('#dose-back').addEventListener('click', () => applyDose());
const driveValue = (config, drive) => `${fmt(config[drive.key], 1)} ${drive.unit}`;
const motionValue = (config, motion) => `${fmt(config[motion.key], motion.digits)} ${motion.unit}`;
/** What a re-tune did beyond moving the drive (or the speed) as asked; empty when there is nothing to add. */
export function tuneNote(t, before, target) {
  const drive = driveOf(before);
  const motion = motionOf(before.mode);
  const limit = `${drive.label}已到${t.config[drive.key] >= drive.hi - 1e-9 ? '上限' : '下限'} ${driveValue(t.config, drive)}`;
  if (!t.reached) return `維持不了 ${fmt(target, 3)} mL：${limit}，${motion.label} ${motionValue(t.config, motion)} 也到極限，現在是 ${fmt(t.run.summary.deposited, 3)} mL`;
  if (t.fallback) return `${limit}，${motion.label}改成 ${motionValue(t.config, motion)} 才能維持 ${fmt(target, 3)} mL`;
  return '';
}
/** What the dose change did, in the words of the line: drive value, motion fallback, result vs target. */
function doseMessage(t, before, target) {
  const drive = driveOf(before);
  const motion = motionOf(before.mode);
  const result = `沉積 ${fmt(S.run.summary.deposited, 3)} mL（目標 ${fmt(target, 3)}）`;
  if (!t.reached && !(t.deposited > 1e-9)) return `這組設定不會有膠沉積到工件${before.mode !== 'point' && before.shutoffDistance > 0 ? `（提前關膠 ${before.shutoffDistance} mm 是否 ≥ 路徑長？）` : ''}，請先檢查路徑與收尾設定`;
  if (!t.reached && t.suggest)
    return `已達設備限制（${needleLabel(before.diameter)}），最接近 ${result}。「膠材」頁的針頭規格改用 ${needleLabel(t.suggest.diameter)}（內徑 ${t.suggest.diameter} mm）在目前速度就能達到；也可用自動最佳化一起選針嘴與速度`;
  if (!t.reached) return `已達設備限制，最接近 ${result}；請換針嘴、圖樣或調整目標`;
  if (t.key === drive.key) return `已將${drive.label}調為 ${driveValue(t.config, drive)}（${motion.label}不變），${result}`;
  if (t.fallback) {
    const way = motion.key === 'speed' ? (t.config.speed < before.speed ? '降速' : '提速') : '改開膠時間';
    return `${drive.label}已到${t.config[drive.key] >= drive.hi ? '上限' : '下限'} ${driveValue(t.config, drive)}，改調${motion.label}：${motionValue(before, motion)} → ${motionValue(t.config, motion)}（已${way}），${result}`;
  }
  return `已將${motion.label}調為 ${motionValue(t.config, motion)}（${drive.label}不變），${result}`;
}
async function applyDose() {
  if (S.busy) return;
  const target = doseTargetMl();
  if (!(target > 0)) return toast('熱源需求為 0，請改用 mL 或 g 作為目標', 'error');
  // Start from the speed the user chose, not from the one an earlier limit forced.
  const before = S.keep.speed && S.config.mode !== 'point' ? { ...S.config, speed: S.keep.speed } : S.config;
  const run = S.run;
  beginBusy('反推膠量設定…', { cancel: () => resetWorker(new Error(CANCELLED)) });
  try {
    const t = await compute('tune', { config: before, target, knob: knobFor(before.mode) });
    if (run !== S.run) return toast('計算期間設定已變更，請再輸入一次膠量');
    const keep = { ml: target, speed: t.key === 'speed' && t.fallback ? before.speed : null };
    if (tryRecompute(t.config, { keep })) toast(doseMessage(t, before, target), t.reached ? 'ok' : 'error');
  } catch (e) {
    if (e.message !== CANCELLED) toast(e.message, 'error');
  } finally {
    endBusy();
    renderDose();
  }
}
