// The current settings and the run simulated from them: recompute, undo history, autosave, profile changes.
import registry from '../../../data/engineering_defaults_v0.3.json';
import { fromRegistry, simulate, VERSION } from '../engine.js';
import { MATERIALS } from '../materials.js';
import { plateOf } from '../overflow.js';
import { readSettings } from '../settings-check.js';
import { PATTERN_NAMES } from '../ui/template.js';
import { PLATE_NAMES } from '../ui/verdicts.js';
import { $, esc, fmt, toast } from './dom.js';
import { store } from './storage.js';
import { renderDose } from './dose.js';
import { renderTab } from './fields.js';
import { exitPress } from './press.js';
import { renderResults } from './results.js';
import { cameraLabels, renderChart, renderMarks, renderState, scene } from './stage.js';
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
  return materialize({ ...fromRegistry(registry, material, architecture), mode: 'pattern' });
}
/** Simulate a candidate; on success it becomes the current configuration. */
export function tryRecompute(candidate, { silent = false, record = true } = {}) {
  try {
    const next = materialize(candidate);
    const run = simulate(next);
    S.config = next;
    S.overrides.set(next.profile, Object.fromEntries(PROFILE_KEYS.map((k) => [k, next[k]])));
    applyRun(run);
    if (record) remember();
    return true;
  } catch (e) {
    if (!silent) toast(e.message, 'error');
    renderTab();
    return false;
  }
}
// Every accepted change of the settings (dispensing, heat source, pattern, press conditions) is one step.
const HISTORY_LIMIT = 80;
const snapshotNow = () => JSON.stringify({ config: S.config, heat: S.heat, pattern: S.pattern });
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
  const kept = store.set('tim-session', JSON.stringify({ version: VERSION, config, heat: S.heat, pattern: S.pattern, tab: S.tab }));
  const note = $('#saved-note');
  if (note) {
    note.textContent = kept ? '已自動保存' : '沒有自動保存';
    note.title = kept ? '設定會自動存在這台電腦的瀏覽器，下次開啟時接著用' : '瀏覽器不讓網頁存資料（儲存空間已滿或無痕視窗），重新整理後設定會不見；請用結果卡最下方的「配置 JSON」匯出備份';
    note.classList.toggle('failed', !kept);
    note.classList.remove('pulse');
    void note.offsetWidth; // restart the animation
    note.classList.add('pulse');
  }
}
export const settingDefaults = () => ({ heat: DEFAULT_HEAT(), pattern: DEFAULT_PATTERN() });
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
  if (tryRecompute(base, { record, silent })) return true;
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
export function switchProfile(material, architecture) {
  const fresh = fromRegistry(registry, material, architecture);
  const saved = S.overrides.get(fresh.profile) || {};
  const carried = Object.fromEntries(Object.entries(S.config).filter(([k]) => !PROFILE_KEYS.includes(k) && !['material', 'architecture', 'profile'].includes(k)));
  const next = { ...fresh, ...carried, ...Object.fromEntries(PROFILE_KEYS.map((k) => [k, saved[k] ?? fresh[k]])) };
  next.material = material;
  next.architecture = architecture;
  next.profile = fresh.profile;
  if (material !== S.config.material) S.heat = { ...S.heat, viscosity: null, flowIndex: null, yieldStress: null };
  if (!tryRecompute(next)) {
    $('#sel-material') && ($('#sel-material').value = S.config.material);
    $('#sel-arch') && ($('#sel-arch').value = S.config.architecture);
  }
}
$('#defaults').onclick = () => {
  scene.clearImport();
  S.heat = DEFAULT_HEAT();
  S.pattern = DEFAULT_PATTERN();
  S.overrides.delete(S.config.profile);
  tryRecompute(initialConfig(S.config.material, S.config.architecture));
  toast('已恢復此情境的研究預設（可按「復原」回到剛才的設定）');
};
export function applyRun(run) {
  exitPress(false);
  if (S.tolCheck) S.tolCheck.stale = true;
  S.playing = false;
  S.time = 0;
  S.run = run;
  S.frame = run.frames[0];
  scene.rebuild({ ...S.config, heatSource: { ...S.heat } }, run);
  scene.setOverlayVisibility({ heatSource: $('#show-heat').checked, exitPath: $('#show-exit').checked, plannedPath: $('#show-planned').checked });
  $('[data-view=feed]').disabled = !pcp();
  $('#scrubber').max = String(Math.ceil(run.duration * 1000));
  renderMarks();
  renderChart();
  renderTab();
  renderDose();
  renderResults();
  renderState();
  cameraLabels();
}
export function renderScenario() {
  const c = S.config;
  const mode = c.mode === 'pattern' ? `依熱源 · ${PATTERN_NAMES[S.pattern.pattern]}` : c.mode === 'line' ? '直線' : '單點';
  const drive = c.architecture === 'P300' ? `${fmt(c.rpm, 0)} rpm` : `${fmt(c.pressure, 0)} psi`;
  $('#scenario').innerHTML = [MATERIALS[c.material].name, c.architecture === 'P300' ? 'P300 PCP' : 'R75 氣壓', mode, drive, c.mode === 'point' ? `${fmt(c.gateDuration, 2)} s` : `${fmt(c.speed, 0)} mm/s`]
    .map((t, i) => `<span class="${i === 0 ? 'glue-chip' : ''}" ${i === 0 ? `style="--glue:#${MATERIALS[c.material].color.toString(16).padStart(6, '0')}"` : ''}>${esc(t)}</span>`)
    .join('');
}
export function describe(c, heat) {
  const mode = c.mode === 'pattern' ? `${PATTERN_NAMES[c.pathSettings?.pattern] || ''}（間距 ${c.pathSettings?.spacing} mm）` : c.mode === 'line' ? `直線 ${c.lineLength} mm` : `單點 ${fmt(c.gateDuration, 3)} s`;
  return `${MATERIALS[c.material].name} · ${c.architecture} · ${mode} · ${c.architecture === 'P300' ? `${fmt(c.rpm, 1)} rpm` : `${fmt(c.pressure, 1)} psi`}${c.mode === 'point' ? '' : ` · ${fmt(c.speed, 1)} mm/s`}${heat ? ` · 熱源 ${heat.width}${heat.shape === 'circle' ? ' Ø' : ` × ${heat.depth}`} mm / ${heat.gap} mm · ${PLATE_NAMES[plateOf(heat)]}` : ''}`;
}
