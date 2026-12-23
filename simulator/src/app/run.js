// The current settings and the run simulated from them: recompute, undo history, autosave, profile changes.
import registry from '../../../data/engineering_defaults_v0.3.json';
import { fromRegistry, simulate, VERSION } from '../engine.js';
import { MATERIALS } from '../materials.js';
import { plateOf } from '../overflow.js';
import { keepDose, recipeConfig } from '../recipes.js';
import { readSettings } from '../settings-check.js';
import { PATTERN_NAMES } from '../ui/template.js';
import { PLATE_NAMES } from '../ui/verdicts.js';
import { $, esc, fmt, toast } from './dom.js';
import { store } from './storage.js';
import { askDose, knobFor, renderDose, tuneNote } from './dose.js';
import { renderTabLater } from './fields.js';
import { schedulePress } from './press.js';
import { renderResults } from './results.js';
import { cameraLabels, renderChart, renderMarks, renderState, scene, syncVoidColor } from './stage.js';
import { DEFAULT_HEAT, DEFAULT_PATTERN, PROFILE_KEYS, S } from './state.js';

export const pcp = () => S.config.architecture === 'P300';
export const pathSettings = () => ({
  shape: S.heat.shape,
  width: S.heat.width,
  depth: S.heat.depth,
  offsetX: S.heat.offsetX,
  offsetY: S.heat.offsetY,
  pattern: S.pattern.pattern,
  spacing: S.pattern.spacing,
  edgeInset: S.pattern.edgeInset,
  spiralShape: S.pattern.spiralShape,
  spiralDirection: S.pattern.spiralDirection,
});
function materialize(c) {
  const next = { ...c, surfaceZ: c.fixtureHeight + c.thickness };
  if (next.mode === 'pattern') next.pathSettings = pathSettings();
  else delete next.pathSettings;
  return next;
}
export function initialConfig(material = 'putty', architecture = 'R75') {
  return materialize(recipeConfig(registry, material, architecture));
}
/**
 * Simulate a candidate; on success it becomes the current configuration. `keep` is the dose a change of pattern
 * holds from now on: what was asked for, or by default what these settings lay.
 */
export function tryRecompute(candidate, { silent = false, record = true, keep = null } = {}) {
  try {
    const next = materialize(candidate);
    const run = simulate(next);
    const same = S.run && Math.abs(run.summary.deposited - S.run.summary.deposited) < 1e-6 && next.speed === S.config.speed;
    S.keep = keep ?? (same ? S.keep : { ml: run.summary.deposited, speed: null });
    S.config = next;
    S.overrides.set(next.profile, Object.fromEntries(PROFILE_KEYS.map((k) => [k, next[k]])));
    applyRun(run);
    if (record) remember();
    return true;
  } catch (e) {
    if (!silent) toast(e.message, 'error');
    renderTabLater();
    return false;
  }
}
// Every accepted change of the settings (dispensing, heat source, pattern, press conditions) is one step.
const HISTORY_LIMIT = 80;
const snapshotNow = () => JSON.stringify({ config: S.config, heat: S.heat, pattern: S.pattern, keep: S.keep });
export function remember() {
  const h = S.history;
  const snap = snapshotNow();
  if (h.list[h.at] !== snap) {
    h.list.length = h.at + 1; // a new change drops what could have been redone
    h.list.push(snap);
    if (h.list.length > HISTORY_LIMIT) h.list.shift();
    h.at = h.list.length - 1;
  }
  renderHistory();
  persistSession();
}
function renderHistory() {
  const h = S.history;
  $('#undo').disabled = h.at <= 0;
  $('#redo').disabled = h.at >= h.list.length - 1;
}
/** The settings as they are saved between visits. An imported workpiece mesh is not stored: its box remains. */
export function persistSession() {
  const config = S.config.workpieceKind === 'plate' ? S.config : { ...S.config, workpieceKind: 'plate', workpieceFile: null };
  const kept = store.set('tim-session', JSON.stringify({ version: VERSION, config, heat: S.heat, pattern: S.pattern, keep: S.keep, tab: S.tab }));
  const note = $('#saved-note');
  if (note) {
    note.textContent = kept ? '已自動保存' : '沒有自動保存';
    note.title = kept ? '設定會自動存在這台電腦的瀏覽器，下次開啟時接著用' : '瀏覽器不讓網頁存資料（儲存空間已滿或無痕視窗），重新整理後設定會不見；請用右欄「匯出與匯入」的「配置 JSON」備份';
    note.classList.toggle('failed', !kept);
    note.classList.remove('pulse');
    void note.offsetWidth; // restart the animation
    note.classList.add('pulse');
  }
}
export const settingDefaults = () => ({ heat: DEFAULT_HEAT(), pattern: DEFAULT_PATTERN() });
/** The dose held when the settings were saved, if it still says something about them. */
const savedKeep = (k) => (Number.isFinite(k?.ml) && k.ml > 0 && k.ml < 1000 ? { ml: k.ml, speed: Number.isFinite(k.speed) && k.speed >= 1 && k.speed <= 800 ? k.speed : null } : null);
/** Saved before v3.3, when everything was pressed with a glass plate; it keeps that (settings-check.js). */
export const fromGlassOnly = (x) => Boolean((x?.heat ?? x?.heatSource) && (x.heat ?? x.heatSource).plate === undefined);
/** Apply saved settings (a session, a history step, an exported configuration). Returns whether it worked. */
export function applySettings(x, { record = true, silent = false } = {}) {
  const before = { heat: S.heat, pattern: S.pattern };
  // Only known fields of the right type and range get in; settings added after it was saved take their defaults.
  const read = readSettings(x, registry, settingDefaults());
  if (!read) return false;
  S.heat = read.heat;
  S.pattern = read.pattern;
  // A mesh that is no longer loaded becomes its box.
  const base = read.config;
  if (base.workpieceKind !== 'plate' && !scene.imported) Object.assign(base, { workpieceKind: 'plate', workpieceFile: null });
  if (tryRecompute(base, { record, silent, keep: savedKeep(x.keep) })) {
    askDose(S.run.summary.deposited); // what these settings lay is what is wanted
    return true;
  }
  S.heat = before.heat;
  S.pattern = before.pattern;
  return false;
}
export function stepHistory(delta) {
  const h = S.history;
  const at = h.at + delta;
  if (at < 0 || at >= h.list.length || S.busy) return;
  const was = h.at;
  h.at = at;
  if (applySettings(JSON.parse(h.list[at]), { record: false })) {
    persistSession();
    toast(delta < 0 ? '已復原' : '已重做');
  } else h.at = was;
  renderHistory();
}
$('#undo').onclick = () => stepHistory(-1);
$('#redo').onclick = () => stepHistory(1);
/** The current settings with another paste or dispenser: its own parameters (calibrated ones kept), the rest as is. */
export function profileConfig(material, architecture) {
  const fresh = fromRegistry(registry, material, architecture);
  const saved = S.overrides.get(fresh.profile) || {};
  const carried = Object.fromEntries(Object.entries(S.config).filter(([k]) => !PROFILE_KEYS.includes(k) && !['material', 'architecture', 'profile'].includes(k)));
  return materialize({ ...fresh, ...carried, ...Object.fromEntries(PROFILE_KEYS.map((k) => [k, saved[k] ?? fresh[k]])), material, architecture, profile: fresh.profile });
}
/**
 * Take over a changed path or dispenser, re-tuned to the dose it had when the page is set to keep it. Returns
 * whether it was taken; what was re-tuned beyond the drive is said in a toast.
 */
export function recomputeKeeping(candidate) {
  if (!S.dose.auto || !(S.keep.ml > 0)) return tryRecompute(candidate);
  const next = materialize(candidate);
  let t = null;
  try {
    t = keepDose(next, S.keep, knobFor(next.mode));
  } catch {
    return tryRecompute(candidate); // says what is wrong with the settings
  }
  const target = S.keep.ml;
  if (!tryRecompute(t.config, { keep: t.keep })) return false;
  const note = tuneNote(t, next, target);
  if (note) toast(note, t.reached ? '' : 'error');
  return true;
}
/** Change the pattern or its geometry; false (and back to the old one) when it cannot be simulated. */
export function changePattern(patch) {
  const previous = S.pattern;
  S.pattern = { ...S.pattern, ...patch };
  if (recomputeKeeping(S.config)) return true;
  S.pattern = previous;
  renderTabLater();
  return false;
}
$('#defaults').onclick = () => {
  const { material, architecture } = S.config;
  scene.clearImport();
  S.heat = DEFAULT_HEAT(material);
  S.pattern = DEFAULT_PATTERN();
  S.overrides.delete(S.config.profile);
  tryRecompute(initialConfig(material, architecture));
  askDose(S.run.summary.deposited);
  toast(`已恢復 ${MATERIALS[material].name}（${architecture}）的預設；按「復原」可回到剛才的設定`);
};
export function applyRun(run) {
  if (S.tolCheck) S.tolCheck.stale = true;
  S.playing = false;
  S.time = 0;
  S.run = run;
  S.frame = run.frames[0];
  scene.rebuild({ ...S.config, heatSource: { ...S.heat } }, run);
  scene.setOverlayVisibility({ heatSource: $('#show-heat').checked, exitPath: $('#show-exit').checked, plannedPath: $('#show-planned').checked });
  $('[data-view=feed]').hidden = !pcp();
  syncVoidColor();
  $('#scrubber').max = String(Math.ceil(run.duration * 1000));
  renderMarks();
  renderChart();
  renderTabLater();
  renderDose();
  schedulePress({ rebuilt: true }); // keeps the last result on show, marked as being recomputed
  renderResults();
  renderState();
  cameraLabels();
}
/** The top bar's chips: the paste and the dispenser (both open their settings). */
export function renderScenario() {
  const c = S.config;
  $('#scenario').innerHTML = `<button class="chip glue-chip" data-open-tab="equipment" data-focus="#sel-material" title="換膠材" style="--glue:#${MATERIALS[c.material].color.toString(16).padStart(6, '0')}">${esc(MATERIALS[c.material].name)}</button><button class="chip" data-open-tab="equipment" data-focus="#sel-arch" title="換出膠架構">${c.architecture === 'P300' ? 'P300 螺桿泵' : 'R75 氣壓'}</button>`;
}
export function describe(c, heat) {
  const mode = c.mode === 'pattern' ? `${PATTERN_NAMES[c.pathSettings?.pattern] || ''}（間距 ${c.pathSettings?.spacing} mm）` : c.mode === 'line' ? `直線 ${c.lineLength} mm` : `單點 ${fmt(c.gateDuration, 3)} s`;
  return `${MATERIALS[c.material].name} · ${c.architecture} · ${mode} · ${c.architecture === 'P300' ? `${fmt(c.rpm, 1)} rpm` : `${fmt(c.pressure, 1)} psi`}${c.mode === 'point' ? '' : ` · ${fmt(c.speed, 1)} mm/s`}${heat ? ` · 熱源 ${heat.width}${heat.shape === 'circle' ? ' Ø' : ` × ${heat.depth}`} mm / ${heat.gap} mm · ${PLATE_NAMES[plateOf(heat)]}` : ''}`;
}
