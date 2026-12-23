// Saved scenarios and their comparison table.
import registry from '../../../data/engineering_defaults_v0.3.json';
import { VERSION } from '../engine.js';
import { judge, metricsOf, rank } from '../optimize.js';
import { plateOf } from '../overflow.js';
import { readScenario } from '../settings-check.js';
import { ICONS } from '../ui/template.js';
import { goalsText, missedAll, OVERFLOW_TEXT, PLATE_NAMES, pressTimeText, thicknessText } from '../ui/verdicts.js';
import { $, beginBusy, busyProgress, endBusy, esc, fmt, tip, toast } from './dom.js';
import { readJson, store } from './storage.js';
import { download } from './exports.js';
import { bindGoals, farthestText, goalControls, settingsText, verdict } from './goals.js';
import { openOptimize } from './optimizer.js';
import { applySettings, settingDefaults } from './run.js';
import { S } from './state.js';
import { CANCELLED, compute, resetWorker, slimRun } from './worker.js';

/** Write the list to the browser; returns whether it was kept. The count turns amber while it is not. */
function persistScenarios() {
  const all = [...S.scenarios, ...S.scenariosUnread];
  S.scenariosSaved = store.set('tim-scenarios', JSON.stringify(all)) || !S.scenarios.length;
  showScenarioCount();
  return S.scenariosSaved;
}
export function showScenarioCount() {
  const n = S.scenarios.length;
  const el = $('#scenario-count');
  el.hidden = !n;
  el.textContent = String(n);
  el.classList.toggle('unsaved', !S.scenariosSaved);
}
const UNSAVED_TEXT = '瀏覽器不讓網頁存資料（儲存空間已滿或無痕視窗）';
const newScenarioId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
/** Scenarios of earlier visits. One this version cannot read stays in the browser untouched. */
export function loadSavedScenarios() {
  const list = readJson('tim-scenarios');
  if (!Array.isArray(list)) return;
  for (const raw of list) {
    const id = typeof raw?.id === 'string' && /^[\w-]{1,40}$/.test(raw.id) ? raw.id : newScenarioId();
    const { scenario } = readScenario(raw, registry, settingDefaults(), id);
    if (scenario) S.scenarios.push(scenario);
    else S.scenariosUnread.push(raw);
  }
}
window.addEventListener('beforeunload', (e) => {
  if (!S.scenariosSaved) e.preventDefault();
});
export function addScenario(entry) {
  const used = new Set(S.scenarios.map((x) => x.name));
  let k = S.scenarios.length + 1;
  while (used.has(`情境 ${k}`)) k++;
  const scenario = { id: newScenarioId(), name: `情境 ${k}`, savedAt: new Date().toISOString(), ...entry };
  S.scenarios.push(scenario);
  if (persistScenarios()) toast(`已存成「${scenario.name}」，共 ${S.scenarios.length} 個情境`, 'ok');
  else toast(`「${scenario.name}」沒有存進瀏覽器：${UNSAVED_TEXT}。它現在只在這個分頁，重新整理就會消失；請到「情境比較」匯出 JSON 備份`, 'error');
  if ($('#scenarios-dialog').open) renderScenarios();
}
export async function saveScenario() {
  let metrics;
  const heat = { ...S.heat };
  const run = S.run;
  if (S.press && !S.press.stale) metrics = metricsOf(run, S.press.result);
  else {
    if (S.busy) return;
    beginBusy('計算壓合後存成情境…', { cancel: () => resetWorker(new Error(CANCELLED)) });
    try {
      metrics = metricsOf(run, await compute('compress', { run: slimRun(run), heat, frames: 0 }, (p) => busyProgress(p)));
    } catch (e) {
      return e.message === CANCELLED ? toast('已取消') : toast(`壓合估算失敗：${e.message}`, 'error');
    } finally {
      endBusy();
    }
    if (run !== S.run || JSON.stringify(heat) !== JSON.stringify(S.heat)) return toast('計算期間設定已變更，請再存一次');
  }
  addScenario({ config: structuredClone(S.config), heat, pattern: { ...S.pattern }, metrics, source: '手動設定' });
}
function loadScenario(x) {
  if (applySettings(x)) {
    $('#scenarios-dialog').close();
    toast(`已載入「${x.name}」`, 'ok');
  }
}
function renderScenarios() {
  const body = $('#scenarios-body');
  const list = S.scenarios;
  const order = rank(
    list.map((x) => ({ ...x.metrics, id: x.id })),
    S.goals,
  ).map((m) => list.find((x) => x.id === m.id));
  const best = (key, dir) => (list.length ? Math.min(...list.map((x) => dir * (x.metrics[key] ?? Infinity * dir))) * dir : null);
  const b = { cover: best('coveredPercent', -1), out: best('squeezeOutMm', 1), dep: best('depositedMl', 1), rise: best('rise', 1) };
  const mark = (v, ref) => (Number.isFinite(ref) && Math.abs(v - ref) < 1e-9 ? 'best' : '');
  const unread = S.scenariosUnread.length;
  const mixed = new Set(list.map((x) => plateOf(x.heat))).size > 1;
  const th = (label, sub = '') => `<th>${label}${sub ? `<br><small>${sub}</small>` : ''}</th>`;
  body.innerHTML = `${goalControls()}
  ${S.scenariosSaved ? '' : `<p class="note warn-note" id="scen-unsaved">這份清單沒有存進瀏覽器：${UNSAVED_TEXT}。重新整理或關閉分頁就會消失，請先用下方「匯出 JSON」備份；刪除不需要的情境也可能騰出空間。</p>`}
  ${unread ? `<p class="note warn-note">另有 ${unread} 個情境的資料不完整，無法列出；原始資料仍留在瀏覽器裡。</p>` : ''}
  ${mixed ? '<p class="note warn-note" id="scen-mixed">清單裡同時有「實際組裝」和「透明板測試」的情境：同樣的設定，透明板的溢出會大很多、壓合也比較久，兩種之間不要直接比溢出和壓合時間。要換算法請「載入」後到壓合頁改「加壓板」，再存一次。</p>' : ''}
  ${
    list.length
      ? `<div class="table-scroll"><table class="cmp scen"><thead><tr><th>#</th><th>情境</th><th>判定${tip(`依上方目標判定：${goalsText(S.goals)}。\n綠色數字為各欄最佳值；第一列加框代表依目標排序的最佳情境（達標者膠量越少越前，未達標者依差距排序）。夾氣與覆蓋來自未校準的模型，僅供相對比較。`)}</th>${th('膠量', 'mL（×需求）')}${th('覆蓋', '%')}<th>溢出${tip(OVERFLOW_TEXT)}<br><small>mm</small></th>${th('膠層', 'mm')}${th('溫升', '°C')}${th('夾氣', '處 / mm²')}${th('壓合')}${th('動作', 's')}<th></th></tr></thead><tbody>
      ${order
        .map((x, i) => {
          const m = x.metrics;
          const j = judge(m, S.goals);
          return `<tr class="${i === 0 && j.pass ? 'top' : ''}"><td>${i + 1}</td><td class="scen-name"><input value="${esc(x.name)}" data-rename="${esc(x.id)}" aria-label="情境名稱"><small>${esc(settingsText(x))}</small><small class="muted">${esc(x.source || '')} · ${esc(new Date(x.savedAt).toLocaleString())}</small></td><td>${verdict(m)}</td><td class="${mark(m.depositedMl, b.dep)}">${fmt(m.depositedMl, 3)} <small>(${fmt(m.volumeRatio, 2)}×)</small></td><td class="${mark(m.coveredPercent, b.cover)}">${fmt(m.coveredPercent, 1)}</td><td class="${mark(m.squeezeOutMm, b.out)}">${fmt(m.squeezeOutMm, 1)}${farthestText(m)}</td><td class="${j.seated ? '' : 'warn'}">${thicknessText(m.bondLineMm)}</td><td class="${j.hot > 1e-9 ? 'warn' : mark(m.rise, b.rise)}">${fmt(m.rise, 2)}</td><td class="${m.voidCount ? 'bad' : ''}">${fmt(m.voidCount, 0)} / ${fmt(m.voidAreaMm2, 1)}</td><td class="${j.slow > 1e-9 ? 'warn' : ''}">${pressTimeText(m.pressTime)}</td><td>${fmt(m.cycle, 2)}</td><td class="row-actions"><button class="chip-btn" data-load="${esc(x.id)}">載入</button><button class="chip-btn" data-remove="${esc(x.id)}">刪除</button></td></tr>`;
        })
        .join('')}
      </tbody></table></div>
`
      : `<div class="empty"><p>還沒有情境。調好一組參數後，在右側結果卡按「存成情境」（未壓合會自動先壓合），或在「自動最佳化」結果中存入。</p></div>`
  }
  <div class="scen-tools">${tip('情境存在這台電腦的瀏覽器中；可匯出 JSON 帶到其他電腦再匯入，或匯出 CSV 到試算表。')}<button class="chip-btn" id="scen-csv" ${list.length ? '' : 'disabled'}>${ICONS.download}匯出 CSV</button><button class="chip-btn" id="scen-export" ${list.length ? '' : 'disabled'}>${ICONS.download}匯出 JSON</button><label class="chip-btn">匯入 JSON<input type="file" id="scen-import" accept=".json,application/json" hidden></label><button class="chip-btn danger" id="scen-clear" ${list.length ? '' : 'disabled'}>清除全部</button></div>`;
  bindGoals(body, renderScenarios);
}
$('#open-optimize').onclick = () => openOptimize();
$('#show-scenarios').onclick = () => {
  renderScenarios();
  $('#scenarios-dialog').showModal();
};
$('#scenarios-body').addEventListener('click', (e) => {
  const el = e.target.closest('button');
  if (!el) return;
  if (el.dataset.load) return loadScenario(S.scenarios.find((x) => x.id === el.dataset.load));
  if (el.dataset.remove) {
    S.scenarios = S.scenarios.filter((x) => x.id !== el.dataset.remove);
    persistScenarios();
    return renderScenarios();
  }
  if (el.id === 'scen-clear' && confirm(`刪除全部 ${S.scenarios.length} 個情境${S.scenariosUnread.length ? `（連同 ${S.scenariosUnread.length} 個無法列出的）` : ''}？`)) {
    S.scenarios = [];
    S.scenariosUnread = [];
    persistScenarios();
    return renderScenarios();
  }
  if (el.id === 'scen-export') return download(JSON.stringify({ application: 'TIM Dispensing Lab', version: VERSION, goals: S.goals, scenarios: S.scenarios }, null, 2), 'TIM_情境.json', 'application/json');
  if (el.id === 'scen-csv') {
    const cols = ['排名', '情境', '判定', '未達標項目', '膠量 mL', '需求倍數', '覆蓋 %', '溢出 mm（95% 周長以內）', '溢出最遠 mm', '加壓板', '膠層 mm', '目標間隙 mm', '溫升 °C', '夾氣 處', '夾氣 mm²', '壓合時間 s', '動作 s', '設定', '來源', '判定用的目標'];
    const order = rank(S.scenarios.map((x) => ({ ...x.metrics, id: x.id })), S.goals).map((m) => S.scenarios.find((x) => x.id === m.id));
    // A name that starts like a formula must stay text in a spreadsheet.
    const quote = (v) => `"${(typeof v === 'string' && /^[=+\-@\t]/.test(v) && !Number.isFinite(Number(v)) ? `'${v}` : String(v)).replaceAll('"', '""')}"`;
    const cell = (v, d) => (Number.isFinite(v) ? v.toFixed(d) : '');
    const rows = order.map((x, i) => {
      const m = x.metrics;
      const j = judge(m, S.goals);
      return [i + 1, x.name, j.pass ? '達標' : '未達標', j.pass ? '' : missedAll(j), cell(m.depositedMl, 4), cell(m.volumeRatio, 3), cell(m.coveredPercent, 2), ...(Number.isFinite(m.squeezeOutMaxMm) ? [cell(m.squeezeOutMm, 2), cell(m.squeezeOutMaxMm, 2)] : ['', cell(m.squeezeOutMm, 2)]), PLATE_NAMES[plateOf(x.heat)], cell(m.bondLineMm, 4), cell(m.gapMm, 4), cell(m.rise, 3), m.voidCount, cell(m.voidAreaMm2, 2), cell(m.pressTime, 1), cell(m.cycle, 3), settingsText(x), x.source || '', goalsText(S.goals)];
    });
    return download(`﻿${[cols, ...rows].map((r) => r.map(quote).join(',')).join('\n')}`, 'TIM_情境比較.csv', 'text/csv');
  }
});
$('#scenarios-body').addEventListener('change', async (e) => {
  const el = e.target;
  if (el.dataset.rename) {
    const x = S.scenarios.find((y) => y.id === el.dataset.rename);
    if (x) x.name = el.value.trim() || x.name;
    if (!persistScenarios()) toast(`名稱沒有存進瀏覽器：${UNSAVED_TEXT}`, 'error');
    return;
  }
  if (el.id === 'scen-import' && el.files?.[0]) {
    try {
      const data = JSON.parse(await el.files[0].text());
      const items = Array.isArray(data) ? data : Array.isArray(data?.scenarios) ? data.scenarios : [];
      if (!items.length) throw new Error('檔案中沒有情境（需要「情境比較」匯出的 JSON）');
      const read = items.map((x) => ({ name: typeof x?.name === 'string' ? x.name.slice(0, 40) : '未命名', ...readScenario(x, registry, settingDefaults(), newScenarioId()) }));
      const good = read.filter((x) => x.scenario);
      const bad = read.filter((x) => !x.scenario);
      const why = bad.length ? `「${bad[0].name}」：${bad[0].problems.slice(0, 2).join('；')}` : '';
      if (!good.length) throw new Error(`檔案中沒有可用的情境（${why}）`);
      S.scenarios.push(...good.map((x) => x.scenario));
      const kept = persistScenarios();
      const skipped = bad.length ? `；略過 ${bad.length} 個內容不對的（${why}）` : '';
      if (kept) toast(`已匯入 ${good.length} 個情境${skipped}`, bad.length ? '' : 'ok');
      else toast(`匯入的 ${good.length} 個情境沒有存進瀏覽器：${UNSAVED_TEXT}。重新整理就會消失，原本的檔案請留著${skipped}`, 'error');
    } catch (err) {
      toast(`匯入失敗：${err.message}`, 'error');
    }
    renderScenarios();
  }
});
export const METRIC_KEYS = ['depositedMl', 'requiredMl', 'volumeRatio', 'coveredPercent', 'squeezeOutMm', 'squeezeOutMaxMm', 'voidCount', 'voidAreaMm2', 'rise', 'cycle', 'pressTime', 'airMode', 'plate', 'bondLineMm', 'gapMm', 'stalled'];
