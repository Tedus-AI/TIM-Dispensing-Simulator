// Changing the paste: what it does to the result, next to the settings that go with the new paste.
import { squeezeRheology } from '../compression.js';
import { simulate } from '../engine.js';
import { MATERIALS } from '../materials.js';
import { judge, metricsOf } from '../optimize.js';
import { applyRecipe, RECIPE_DOSE, RECIPE_GAP, requirementMl } from '../recipes.js';
import { driveOf } from '../tuning.js';
import { AIR_HELD_NOTE, missedSentence, pressTimeOf, pressTimeText, thicknessText } from '../ui/verdicts.js';
import { $, esc, fmt, toast } from './dom.js';
import { askDose } from './dose.js';
import { pressFresh, roughCell } from './press.js';
import { profileConfig, tryRecompute } from './run.js';
import { S } from './state.js';
import { canCompute, createPool, POOL_SIZE } from './worker.js';

const dialog = $('#material-dialog');
const body = $('#material-body');
const LONG = 600; // s: a press this long gets a remark on what more force would do
const COLUMNS = ['now', 'recipe', 'only'];
/** The comparison on show: { material, keepGap, options, results, pool }; null while the dialog is closed. */
let view = null;

/** The three sets of settings side by side. */
function optionsFor(material, keepGap) {
  const config = profileConfig(material, S.config.architecture);
  // A rheology fitted for the paste in use says nothing about another one.
  const heat = { ...S.heat, viscosity: null, flowIndex: null, yieldStress: null };
  return {
    now: { config: S.config, heat: S.heat, run: S.run },
    recipe: applyRecipe(config, heat, { keepGap }),
    only: { config, heat, run: simulate(config) },
  };
}
export function openMaterial(material) {
  try {
    view = { material, keepGap: false, options: optionsFor(material, false), results: {}, pool: canCompute() ? createPool(Math.min(3, POOL_SIZE)) : null };
  } catch (e) {
    view = null;
    return toast(`無法換成 ${MATERIALS[material].name}：${e.message}`, 'error');
  }
  if (pressFresh()) view.results.now = metricsOf(S.run, S.press.result);
  render();
  dialog.showModal();
  $('#material-recipe').focus();
  COLUMNS.forEach(estimate);
}
/** Press one of the sets in the background and fill in its column. */
function estimate(column) {
  const v = view;
  const option = v.options[column];
  if (v.results[column] || !v.pool) return;
  const cellSize = roughCell(option.heat) ?? option.heat.cellSize;
  v.pool.run('preview', { config: option.config, heat: { ...option.heat, cellSize } }).then(
    (metrics) => {
      if (view !== v || v.options[column] !== option) return; // closed, or the gap choice changed meanwhile
      v.results[column] = metrics;
      update();
    },
    (e) => {
      if (view !== v || v.options[column] !== option) return;
      v.results[column] = { error: e.message };
      update();
    },
  );
}
const ratioOf = (o) => o.run.summary.deposited / Math.max(1e-12, requirementMl(o.heat));
const digitsOf = (gap) => (gap < 0.1 ? 3 : 2);
/** Settings and results per row: [label, cell text of an option], the results waiting for the squeeze. */
function rowsOf(v) {
  const point = v.options.now.config.mode === 'point';
  const drive = driveOf(v.options.now.config);
  const setting = (label, value) => [label, (k) => value(v.options[k])];
  const result = (label, value) => [
    label,
    (k) => {
      const m = v.results[k];
      if (!m) return v.pool ? '<span class="wait">計算中…</span>' : '—';
      return m.error ? '<span class="wait">算不出來</span>' : value(m);
    },
  ];
  const min = MATERIALS[v.material].minBondLine;
  return [
    ['組裝間隙', (k) => `${fmt(v.options[k].heat.gap, digitsOf(v.options[k].heat.gap))} mm${k !== 'now' && v.options[k].heat.gap < min - 1e-9 ? `<small class="warn">比最薄 ${min} mm 還小</small>` : ''}`],
    setting('針嘴內徑', (o) => `${fmt(o.config.diameter, 2)} mm`),
    setting('針嘴離面', (o) => `${fmt(o.config.standoff, 1)} mm`),
    ...(point ? [setting('開膠時間', (o) => `${fmt(o.config.gateDuration, 2)} s`)] : [setting('移動速度', (o) => `${fmt(o.config.speed, 1)} mm/s`)]),
    setting(drive.key === 'rpm' ? '轉速' : '壓力', (o) => `${fmt(o.config[drive.key], 1)} ${drive.unit}`),
    setting('膠量', (o) => {
      const ml = o.run.summary.deposited;
      return `${fmt(ml, ml < 0.1 ? 4 : 3)} mL<small>需求的 ${fmt(ratioOf(o), ratioOf(o) < 10 ? 2 : 0)}×</small>`;
    }),
    result('覆蓋率', (m) => `${fmt(m.coveredPercent, 1)} %`),
    result('溢膠', (m) => `${fmt(m.squeezeOutMm, 1)} mm`),
    result('TIM 溫升', (m) => `${fmt(m.rise, 2)} °C`),
    result('壓合時間', (m) => pressTimeOf(m)),
    result('判定', (m) => {
      const j = judge(m, S.goals);
      return j.pass ? '<span class="ok-badge">達標</span>' : `<span class="no-badge">未達標</span><small>${esc(missedSentence(j))}</small>`;
    }),
  ];
}
/** What the table alone does not say. */
function notesOf(v) {
  const { recipe } = v.options;
  const notes = [];
  if (!recipe.reached) {
    const drive = driveOf(recipe.config);
    const low = ratioOf(recipe) > RECIPE_DOSE;
    notes.push(`整組換的膠量做不到 ${fmt(RECIPE_DOSE, 2)}×：${drive.label}已到${low ? '下限' : '上限'} ${fmt(recipe.config[drive.key], 1)} ${drive.unit}，${low ? '最少' : '最多'}只能出到 ${fmt(ratioOf(recipe), 2)}×。表裡是實際鋪出的量。`);
  }
  const m = v.results.recipe;
  if (m && !m.error && m.pressTime > LONG && !m.airHeld) {
    const n = squeezeRheology(recipe.config, recipe.heat).flowIndex;
    const force = recipe.heat.pressKgf;
    notes.push(`${fmt(force, 0)} kgf 要壓 ${pressTimeText(m.pressTime)}，因為膠層只有 ${thicknessText(recipe.heat.gap)} mm。壓合力加到 ${fmt(force * 2, 0)} kgf 時，大約 ${pressTimeText(m.pressTime * 2 ** (-1 / n))}（用剪切變稀指數 ${fmt(n, 2)} 估算）。`);
  }
  const rough = roughCell(recipe.heat);
  if (rough) notes.push(`熱源比較大，這裡先用 ${fmt(rough, 1)} mm 粗網格估算；套用後會用細網格重算。`);
  if (COLUMNS.some((k) => v.results[k]?.airHeld)) notes.push(AIR_HELD_NOTE);
  if (!v.pool) notes.push('這個瀏覽器不支援背景計算，所以只列出設定，沒有壓合結果。');
  return notes;
}
const rowsHtml = (v) =>
  rowsOf(v)
    .map(([label, cell]) => `<tr><th scope="row">${label}</th>${COLUMNS.map((k) => `<td class="${k === 'recipe' ? 'pick' : ''}">${cell(k)}</td>`).join('')}</tr>`)
    .join('');
const notesHtml = (v) =>
  notesOf(v)
    .map((t) => `<p class="note">${esc(t)}</p>`)
    .join('');
/** Fill in what arrived. The buttons stay the same elements, so a click under way is not lost. */
function update() {
  $('#material-rows').innerHTML = rowsHtml(view);
  $('#material-notes').innerHTML = notesHtml(view);
}
function render() {
  const v = view;
  const name = MATERIALS[v.material].name;
  const now = MATERIALS[S.config.material].name;
  const drive = driveOf(v.options.now.config);
  const alone = ratioOf(v.options.only);
  const times = alone >= 2 ? `只換膠材的話，膠量會變成需求的 ${fmt(alone, alone < 10 ? 1 : 0)} 倍。` : alone < 1 ? `只換膠材的話，膠量只有需求的 ${fmt(alone, 2)} 倍，填不滿間隙。` : '';
  const gap = S.heat.gap;
  const same = Math.abs(gap - RECIPE_GAP[v.material]) < 1e-9;
  body.innerHTML = `<form method="dialog" id="material-form">
    <div class="dialog-head"><h2>換成 ${esc(name)}</h2><button type="button" data-material="cancel" class="ghost icon-only" aria-label="關閉">✕</button></div>
    <p class="lead">間隙、針嘴和${drive.key === 'rpm' ? '轉速' : '壓力'}要跟著膠材換。${times}</p>
    <div class="table-scroll"><table class="switch"><thead><tr><th></th><th scope="col">現在<small>${esc(now)}</small></th><th scope="col" class="pick">整組換（建議）<small>${esc(name)}</small></th><th scope="col">只換膠材<small>${esc(name)}</small></th></tr></thead><tbody id="material-rows">${rowsHtml(v)}</tbody></table></div>
    <div id="material-notes" aria-live="polite">${notesHtml(v)}</div>
    <label class="check"><input type="checkbox" id="material-gap" ${v.keepGap ? 'checked' : ''} ${same ? 'disabled' : ''}><span>間隙由機構決定，保留 ${fmt(gap, digitsOf(gap))} mm，只調針嘴和${drive.key === 'rpm' ? '轉速' : '壓力'}</span></label>
    <div class="dialog-actions"><button type="button" class="chip-btn" data-material="cancel">取消</button><span></span><button type="button" class="chip-btn" data-material="only">只換膠材</button><button type="submit" class="primary" id="material-recipe">整組換</button></div>
  </form>`;
}
function take(column) {
  const { material, options } = view;
  const { config, heat } = options[column];
  const before = S.heat;
  dialog.close();
  S.heat = { ...heat };
  if (!tryRecompute(config)) {
    S.heat = before;
    return;
  }
  if (column === 'recipe') askDose(S.run.summary.deposited);
  const name = MATERIALS[material].name;
  toast(column === 'recipe' ? `已換成 ${name}，間隙、針嘴和膠量也一起換了；按「復原」可回到剛才的設定` : `已換成 ${name}，其他設定不變；按「復原」可回到剛才的設定`, 'ok');
}
body.addEventListener('submit', (e) => {
  e.preventDefault();
  if (view) take('recipe');
});
body.addEventListener('click', (e) => {
  const what = e.target.closest('[data-material]')?.dataset.material;
  if (what === 'cancel') dialog.close();
  else if (what === 'only') take('only');
});
body.addEventListener('change', (e) => {
  if (e.target.id !== 'material-gap') return;
  view.keepGap = e.target.checked;
  view.options = { ...view.options, recipe: optionsFor(view.material, view.keepGap).recipe };
  delete view.results.recipe;
  update();
  estimate('recipe');
});
dialog.addEventListener('close', () => {
  view?.pool?.close();
  view = null;
});
