// Right column: the verdict on the current settings, the five figures behind it, and everything else folded below.
import registry from '../../../data/engineering_defaults_v0.3.json';
import { VERSION } from '../engine.js';
import { limited } from '../goals.js';
import { beadMatch, judge, metricsOf, needleLabel } from '../optimize.js';
import { plateOf } from '../overflow.js';
import { readSettings } from '../settings-check.js';
import { stackedBead } from '../stacking.js';
import { driveOf } from '../tuning.js';
import { ICONS, PATTERN_NAMES } from '../ui/template.js';
import { AIR_HELD_NOTE, issueParts, missedSentence, OVERFLOW_TEXT, PLATE_NAMES, pressTimeParts, pressTimeText, thicknessText } from '../ui/verdicts.js';
import { $, esc, fmt, tip, toast } from './dom.js';
import { requiredMl } from './dose.js';
import { exportConfig, exportCsv, exportImage, exportReport } from './exports.js';
import { gaugeNear } from './fields.js';
import { bindGoals, goalControls, goalsTip, renderLater } from './goals.js';
import { showStage, startPress } from './press.js';
import { applySettings, describe, fromGlassOnly, pcp, settingDefaults } from './run.js';
import { saveScenario } from './scenarios.js';
import { renderChart } from './stage.js';
import { AIR_MODE_SHORT, S } from './state.js';
import { runTolerance, setTolerance, toleranceHtml } from './tolerance.js';

// What the stretch ratio means, shared by the result details and the optimiser table.
export function beadTipText(b, nozzle) {
  const r = b.speedRatio;
  return [
    `拉細倍率 ×${fmt(r, 1)}＝針嘴平均移動速度 ÷ 膠從針嘴流出的速度＝針嘴內孔截面 ÷ 膠條截面。`,
    '約 ×1 時，膠像一條和針嘴差不多粗的繩子放到面上；0.7–1.5 為 AI 初估的良好範圍。',
    r > 1.5 ? `大於 1.5 是「被拉細」：膠條截面只有內孔的 1/${fmt(r, 1)}，被拉成細線，容易斷線或粗細不均。` : r < 0.7 ? '小於 0.7 是「堆疊」：膠出得比針嘴走得快，會堆疊、捲折、包住空氣。' : '',
    `匹配內徑約 ${fmt(b.matchedId, 2)} mm${gaugeNear(b.matchedId) ? `，最接近 ${gaugeNear(b.matchedId)}` : '，不在常見針頭範圍內'}（目前 ${needleLabel(nozzle)}，${fmt(nozzle, 2)} mm）。平均移動速度約 ${fmt(b.averageSpeed, 0)} mm/s；轉角與加速度會讓它低於設定速度。`,
  ]
    .filter(Boolean)
    .join('\n');
}
// Where stacked glue stands highest, in words.
const STACK_WHERE = { centre: '中心', vertex: '轉角或尖端', path: '路徑上', point: '膠點', none: '' };
// What it means when the needle tip meets glue of an earlier pass, for the results, the warnings and the
// optimiser table. `st` is stackedBead(run) (or the optimiser's copy of it).
export const stackText = (st, standoff) =>
  `重複經過的地方膠會疊起來，${STACK_WHERE[st.contactWhere || st.where] || '路徑上'}疊到針嘴高度（針嘴離面 ${fmt(standoff, 1)} mm），針嘴碰到前一道膠：新出的膠被針嘴壓扁往兩側攤開，高出針嘴的膠被推到旁邊，最高約 ${fmt(st.maxHeight, 2)} mm。這些已算進 3D 膠形與壓合；沒算的是針頭沾膠，沾上的膠可能被拖走、牽絲或之後掉落。可提高針距、改用不重複走的圖樣，或減少膠量。`;

/** Settings and result in the words of the table's corner: the pattern and the dose it was made with. */
function subject() {
  const c = S.config;
  const name = c.mode === 'pattern' ? PATTERN_NAMES[S.pattern.pattern] : c.mode === 'line' ? '直線' : '單點';
  const required = requiredMl();
  return required > 0 ? `${name} · ${fmt(S.run.summary.deposited / required, 2)}×` : name;
}
/** What the block at the top says: { state, title, text }. */
function headline(m, j) {
  const { state, error } = S.pressJob;
  const old = S.press?.stale;
  if (state === 'failed') return { state: 'fail', title: '壓合沒有算完', text: error };
  if (state === 'idle') return { state: 'busy', title: '還沒有壓合結果', text: '這個瀏覽器不支援背景計算，按「壓合」開始（計算時畫面會停住）' };
  if (S.press?.coarse && !old) return { state: 'busy', title: '細算中…', text: `下面是 ${fmt(S.press.result.grid.cellSize, 1)} mm 粗網格的初步結果：${j.pass ? '達標' : missedSentence(j)}` };
  if (state !== 'done') return { state: 'busy', title: old ? '重新計算中…' : '計算中…', text: old ? '下面先保留上一次的結果' : '正在模擬壓合' };
  if (j.pass) return { state: 'pass', title: '達標', text: `覆蓋率、溢膠、膠層${limited(S.goals.rise) ? '、溫升' : ''}${limited(S.goals.pressTime) ? '、壓合時間' : ''}都符合目標` };
  return { state: 'miss', title: '未達標', text: missedSentence(j) + (j.seated || j.unknown ? '' : `（停在 ${thicknessText(m.bondLineMm)} mm，${m.stalled === 'time' ? '保壓時間不夠' : '壓合力推不動'}）`) };
}
/** Progress of the background squeeze, without redrawing the column. */
export function showPressProgress() {
  const bar = $('#verdict-progress');
  if (!bar) return;
  bar.hidden = S.pressJob.state !== 'running' || S.pressJob.progress < 0.02;
  bar.firstElementChild.style.width = `${Math.round(S.pressJob.progress * 100)}%`;
}
const NO_GOAL = '<span class="none">未設定</span>';
/** One of the five figures. `ok`: true / false against its goal, null without one. */
const figure = (label, sub, value, unit, ok, goal, note = '') =>
  `<tr class="${ok === null ? '' : ok ? 'ok' : 'miss'}"><th scope="row">${label}${tip(note)}${sub ? `<small>${sub}</small>` : ''}</th><td><b>${value}</b> ${unit}</td><td class="goal">${ok === null ? '' : `<i>${ok ? '✓' : '✕'}</i> `}${goal}</td></tr>`;
function figuresHtml(p, m, j) {
  const g = S.goals;
  const pr = p?.press;
  const [time, unit] = pressTimeParts(pr?.pressTime, pr?.airHeld);
  const none = !p;
  const riseGoal = limited(g.rise);
  const timeGoal = limited(g.pressTime);
  return [
    figure('TIM 溫升', none ? '' : `全覆蓋時 ${fmt(p.thermal.idealRise, 2)}`, none ? '—' : fmt(p.thermal.rise, 2), '°C', none || !riseGoal ? null : !(j.hot > 1e-9), riseGoal ? `≤ ${g.rise}` : NO_GOAL, `膠層這一段的溫升：（膠層厚度 ÷ 導熱率＋接觸熱阻）÷ 濕潤面積 × 元件功耗 ${fmt(S.heat.power, 0)} W。一維估算，不含散熱器與環境。`),
    figure('覆蓋率', '', none ? '—' : fmt(p.coveredPercent, 1), '%', none ? null : !(j.short > 1e-9), `≥ ${g.coverage}`, '熱源面積裡被膠蓋住、沒有夾氣的比例。'),
    figure('膠層厚度', '', none ? '—' : thicknessText(m.bondLineMm), 'mm', none ? null : j.seated, '到墊片', `壓合停下時的膠層厚度；目標是壓到墊片，也就是組裝間隙 ${thicknessText(S.heat.gap)} mm。`),
    figure('溢膠', none ? '' : `最遠 ${fmt(p.squeezeOutMaxMm, 1)}`, none ? '—' : fmt(p.squeezeOutMm, 1), 'mm', none ? null : !(j.over > 1e-9), `≤ ${g.overflow}`, `${OVERFLOW_TEXT}${p?.plate === 'part' ? '\n實際組裝：擠出的膠當作貼著元件側面的四分之一圓膠條，溢膠是它往外的寬度。' : p ? '\n透明板測試：膠在熱源外仍是間隙厚的一層膜，溢膠是膜的邊緣。' : ''}`),
    figure('壓合時間', pr?.airHeld ? '只看數量級' : pr?.stalled ? '沒有壓到墊片' : '', none ? '—' : `${pr.airHeld ? '約 ' : ''}${time}`, unit, none || !timeGoal ? null : !(j.slow > 1e-9), timeGoal ? `≤ ${pressTimeText(g.pressTime)}` : NO_GOAL, `用 ${fmt(S.heat.pressKgf, 1)} kgf 從接觸膠壓到墊片的時間。${pr?.airHeld ? `\n${AIR_HELD_NOTE}` : ''}`),
  ].join('');
}
/** A part that folds; which ones are open survives redrawing. */
const fold = (key, title, brief, body, cls = '') =>
  `<details class="fold ${cls}" data-fold="${esc(key)}" ${S.open.has(key) ? 'open' : ''}><summary><span class="fold-title">${title}</span><span class="fold-brief">${brief}</span></summary><div class="fold-body">${body}</div></details>`;
const rows = (list) => `<dl class="rows">${list.filter(Boolean).map(([k, v, note]) => `<div><dt>${k}${tip(note)}</dt><dd>${v}</dd></div>`).join('')}</dl>`;

function dispenseHtml(run, c) {
  const s = run.summary;
  const e = run.ending;
  const drive = driveOf(c);
  const b = beadMatch(run);
  const st = stackedBead(run);
  const required = requiredMl();
  const ratio = e.endToMiddleRatio;
  const what = c.mode === 'point' ? '膠點' : '膠條';
  const shape = s.maxHeight > c.standoff + 1e-9 ? '高於針嘴，埋針' : s.flattened ? '被針嘴壓平' : '自然形狀';
  return rows([
    ['沉積', `${fmt(s.deposited, 3)} mL · ${fmt(s.deposited * c.density, 3)} g`],
    ['需求', `${fmt(required, 3)} mL${required > 0 ? `（目前 ${fmt(s.deposited / required, 2)}×）` : ''}`, '熱源面積 × 組裝間隙。'],
    ['出口總計', `${fmt(s.output, 3)} mL`, '從針嘴流出的全部膠量，含離開工件表面之後才流出的。'],
    [drive.label, `${fmt(c[drive.key], 1)} ${drive.unit}`],
    c.mode === 'point' ? null : ['移動速度', `${fmt(c.speed, 1)} mm/s`],
    ['開膠時間', `${fmt(run.gate, 2)} s`],
    ['動作完成', `${fmt(e.motionEnd, 2)} s`],
    [`${what}高 / ${c.mode === 'point' ? '直徑' : '寬'}`, `${fmt(s.maxHeight, 2)} / ${fmt(s.maxWidth, 1)} mm<small>${shape}</small>`, `自然高度約 ${fmt(s.freeHeight, 2)} mm，針嘴離面 ${fmt(c.standoff, 1)} mm。低於自然高度時膠被針嘴壓平、變寬，膠量不變。`],
    st?.overlap ? ['疊膠最高', `${fmt(st.maxHeight, 2)} mm<small>${st.contact ? '碰到針嘴' : '低於針嘴'}</small>`, '路徑重複經過的地方膠會疊起來；3D 膠形與壓合都已算進去。'] : null,
    b.speedRatio === null ? null : ['針嘴與膠條', `×${fmt(b.speedRatio, 2)}<small>${b.state === 'stretched' ? '被拉細' : b.state === 'piled' ? '堆疊' : '良好'}</small>`, beadTipText(b, c.diameter)],
    ratio === null ? null : ['末段 / 中段', `×${fmt(ratio, 2)}`, '路徑末段與中段的每 mm 膠量比，看收尾是否堆膠（大於 1）或欠膠（小於 1）；0.5–1.5 為 AI 初估的比較帶。'],
  ]);
}
function squeezeHtml(p) {
  if (!p) return '<p class="note">壓合算完後顯示。</p>';
  const pr = p.press;
  const air = pr.airMode === 'compressible';
  return `${rows([
    ['加壓板', PLATE_NAMES[p.plate]],
    ['壓合力', `${fmt(pr.forceKgf, 1)} kgf`],
    ['最大用到', `${fmt(pr.peakForceKgf ?? pr.forceKgf, 1)} kgf`, '剛接觸時受下降速度上限限制，可能用不到設定的力。'],
    ['墊片座落壓力', `${fmt(pr.seatPressureKPa, 0)} kPa`],
    ['熱阻', `${fmt(p.thermal.resistance, 4)} K/W`, `面積熱阻 θ ${fmt(p.thermal.impedanceCm2, 3)} °C·cm²/W`],
    ['夾氣處理', AIR_MODE_SHORT[S.press.settings.airMode]],
    ['熱源內夾氣', p.voidCount ? `${p.voidCount} 處 · ${fmt(p.voidAreaMm2, 1)} mm²` : '沒有大於 0.75 mm² 的'],
    air ? ['封住 / 排出', `${pr.sealed} / ${pr.vented} 次`] : null,
    air ? ['留下的氣泡', `${pr.remaining} 個<small>含小於 0.75 mm² 的</small>`] : null,
    air && pr.peakBubbleKPa ? ['氣泡最高壓力', `${fmt(pr.peakBubbleKPa, 0)} kPa`] : null,
    air && pr.remaining ? ['靜置回脹', `${fmt(pr.relaxTime, pr.relaxTime < 10 ? 1 : 0)} s<small>${pr.settled ? '已穩定' : '仍在回脹'}</small>`, '壓到墊片後膠壓消退，被壓縮的氣泡會脹回來。'] : null,
    ['熱源外的膠', `${fmt(p.outsideMl, 3)} mL`],
    p.plate === 'part' ? ['邊緣膠條高', `${fmt(p.filletHeightMm, 2)} mm`, '從工件面算起；請和元件側面的高度比對。'] : null,
    ['計算網格', `${fmt(S.press.result.grid.cellSize, 2)} mm`],
  ])}<div class="btn-row"><button class="chip-btn" id="press-replay">${ICONS.play}看壓合過程</button><button class="chip-btn" id="press-save">保存為壓合基準</button></div>`;
}
function endingHtml(run) {
  const e = run.ending;
  const s = run.summary;
  return `<ol class="timeline">
      <li class="off"><b>${fmt(e.commandOff, 3)} s</b>關膠指令</li>
      <li class="arrive"><b>${fmt(e.movementEnd, 3)} s</b>到達終點</li>
      <li class="lift"><b>${fmt(e.liftStart, 3)} s</b>開始抬針</li>
      <li class="exit"><b>${fmt(e.motionEnd, 3)} s</b>退離完成</li>
    </ol>${rows([
      ['停移後流出', `${fmt(e.afterStopVolume * 1000, 2)} µL（${fmt(e.afterStopPercent, 1)}%）`, `針嘴停止移動後仍流出的膠。其中離開工件表面後的 ${fmt(s.offSurface * 1000, 2)} µL 形狀不定，只記帳、不加入膠形。`],
      pcp() && e.reverseStart !== null ? ['反轉回收', `${fmt(s.recovered * 1000, 2)} µL`] : null,
    ])}`;
}
function ledgerHtml() {
  const line = (label, id) => `<div><dt>${label}</dt><dd id="${id}"></dd></div>`;
  return `<dl class="rows">${line('時間', 'led-t')}${line('針嘴 X / Y / Z', 'led-xyz')}${line('移動速度', 'led-v')}${line('膠筒剩餘', 'led-rem')}${line('工件沉積', 'led-dep')}${line('離面後出膠', 'led-off')}${pcp() ? line('暫存 / 回收', 'led-pend') : ''}${line('預填固定持膠', 'led-fixed')}${line('體積對帳誤差', 'led-bal')}</dl>`;
}
function baselineHtml(p) {
  const b = S.baseline;
  let html = '';
  if (b) {
    const d = S.run.summary.deposited - b.summary.deposited;
    const changed = Object.keys(S.config).filter((k) => typeof S.config[k] !== 'object' && S.config[k] !== b.config[k]);
    for (const k of new Set([...Object.keys(S.config.pathSettings || {}), ...Object.keys(b.config.pathSettings || {})])) if (S.config.pathSettings?.[k] !== b.config.pathSettings?.[k]) changed.push('pathSettings.' + k);
    const val = (cfg, k) => (k.startsWith('pathSettings.') ? (cfg.pathSettings?.[k.slice(13)] ?? '—') : cfg[k]);
    html += rows([['沉積', `${fmt(b.summary.deposited, 3)} → ${fmt(S.run.summary.deposited, 3)} mL<small>${d >= 0 ? '+' : ''}${fmt(d, 3)} mL</small>`], ...changed.map((k) => [`<code>${esc(k)}</code>`, `${esc(val(b.config, k))} → ${esc(val(S.config, k))}`])]);
  }
  const q = S.pressBaseline;
  if (q && p)
    html += rows([
      ['覆蓋率', `${fmt(q.summary.coveredPercent, 1)} → ${fmt(p.coveredPercent, 1)}%`],
      ['夾氣', `${q.summary.voidCount} → ${p.voidCount} 處`],
      ['TIM 溫升', `${fmt(q.summary.thermal.rise, 2)} → ${fmt(p.thermal.rise, 2)} °C`],
      ['壓合基準', `<span class="wrap">${esc(q.describe)}</span>`],
    ]);
  return `${html || '<p class="note">先保存目前的設定，再改參數比較差異；曲線圖會疊上基準。</p>'}<div class="btn-row"><button class="chip-btn" id="save-baseline">${b ? '改用目前設定當基準' : '保存目前為基準'}</button></div>`;
}
const EXPORTS = `<div class="btn-row wrap">
      <button class="chip-btn" id="export-report">${ICONS.report}報告</button>
      <button class="chip-btn" id="export-json">${ICONS.download}配置 JSON</button>
      <button class="chip-btn" id="export-csv">${ICONS.download}結果 CSV</button>
      <button class="chip-btn" id="export-image">${ICONS.download}畫面 PNG</button>
      <label class="chip-btn">${ICONS.upload}匯入配置<input type="file" id="import-config" accept=".json,application/json" hidden></label>
    </div><p class="note">報告是一頁 HTML，可用瀏覽器列印成 PDF；配置 JSON 可以匯入回來；CSV 是每 10 ms 的時間序列。</p>`;

export function renderResults() {
  const run = S.run;
  const c = S.config;
  const p = S.press?.result.summary;
  const m = S.press ? metricsOf(run, S.press.result) : null;
  const j = m ? judge(m, S.goals) : null;
  const head = headline(m, j);
  const fresh = S.press && !S.press.stale;
  const pile = stackedBead(run);
  // What needs a change of settings comes first; what the model leaves out is folded away below it.
  const pressed = fresh ? S.press.result : null;
  const issues = [...(pile.contact ? [stackText(pile, c.standoff)] : []), ...(run.issues || []), ...(pressed?.issues || [])];
  const flagged = new Set(issues);
  const notes = [...run.warnings, ...(pressed?.warnings || [])].filter((w) => !flagged.has(w));
  const s = run.summary;
  const box = $('#results');
  const scroll = box.scrollTop;
  box.innerHTML = `
  <section class="verdict ${head.state}" aria-live="polite">
    <div class="verdict-head"><h2>${head.title}</h2><span>${PLATE_NAMES[plateOf(S.heat)]} · 未校準</span></div>
    <p>${esc(head.text)}</p>
    ${S.pressJob.state === 'failed' || S.pressJob.state === 'idle' ? '<button class="chip-btn" id="press-retry">壓合</button>' : ''}
    <div class="progress" id="verdict-progress" hidden><i></i></div>
  </section>
  <table class="figures ${head.state === 'busy' ? 'old' : ''}">
    <thead><tr><th scope="col">${S.press?.stale ? '上一次' : esc(subject())}</th><th scope="col">結果</th><th scope="col">目標</th></tr></thead>
    <tbody>${figuresHtml(p, m, j)}</tbody>
  </table>
  <div class="btn-row main">
    <button class="chip-btn" id="scenario-save">存成情境</button>
    <button class="chip-btn" id="tol-open" aria-expanded="${S.open.has('tolerance')}">公差檢查</button>
    <button class="chip-btn" id="goals-open" aria-expanded="${S.open.has('goals')}">改目標</button>
  </div>
  ${S.open.has('goals') ? `<section class="sub" id="goals-box"><div class="sub-head"><h3>目標${goalsTip()}</h3></div>${goalControls()}</section>` : ''}
  ${S.open.has('tolerance') ? toleranceHtml() : ''}
  <section class="notes-sec">
    <h3>需要注意 ${issues.length}</h3>
    ${
      issues.length
        ? issues
            .map(issueParts)
            .map((x) => fold(`issue:${x.title.replace(/[\d.]+/g, '')}`, esc(x.title), '', `<p>${esc(x.text)}</p>`, 'issue'))
            .join('')
        : `<p class="note">${fresh ? '沒有需要處理的項目。' : '點膠設定沒有需要處理的項目；壓合算完後再檢查一次。'}</p>`
    }
  </section>
  <section class="notes-sec">
    <h3>細節</h3>
    ${fold('dispense', '出膠', `${fmt(s.deposited, 3)} mL · ${fmt(run.ending.motionEnd, 2)} s`, dispenseHtml(run, c))}
    ${fold('squeeze', '壓合與氣泡', p ? (p.voidCount ? `夾氣 ${p.voidCount} 處` : '沒有明顯夾氣') : '計算中', squeezeHtml(p))}
    ${fold('ending', '收尾時序', `關膠 ${fmt(run.ending.commandOff, 2)} s`, endingHtml(run))}
    ${fold('ledger', '即時帳目', '<span id="led-brief"></span>', ledgerHtml())}
    ${fold('baseline', '基準比較', S.baseline || S.pressBaseline ? '已保存' : '尚未保存', baselineHtml(p))}
    ${fold('limits', '模型界線', `${notes.length} 項`, notes.map((w) => `<p>${esc(w)}</p>`).join(''))}
    ${fold('export', '匯出與匯入', '報告、CSV、JSON', EXPORTS)}
  </section>`;
  if (S.open.has('goals')) bindGoals(box, () => {});
  box.scrollTop = scroll;
  showPressProgress();
  renderLedger();
}
/** The live figures of the ledger; called with every frame of the playback. */
export function renderLedger() {
  const f = S.frame;
  if (!f) return;
  const set = (id, text) => {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  };
  set('led-brief', `膠筒剩 ${fmt(f.remaining, 2)} mL`);
  set('led-t', `${fmt(f.t, 3)} s`);
  set('led-xyz', `${fmt(f.x, 1)} / ${fmt(f.y, 1)} / ${fmt(f.z, 2)} mm`);
  set('led-v', `${fmt(f.speed, 1)} mm/s`);
  set('led-rem', `${fmt(f.remaining, 3)} mL`);
  set('led-dep', `${fmt(f.deposited, 5)} mL`);
  set('led-off', `${fmt(f.offSurface * 1000, 2)} µL`);
  set('led-pend', `${fmt(f.pending * 1000, 2)} / ${fmt(f.recovered * 1000, 2)} µL`);
  set('led-fixed', `${fmt(f.fixed, 3)} mL`);
  set('led-bal', `${f.balance.toExponential(1)} mL`);
}
/** Open a folded part of the column (the tolerance check from its shortcut, for example). */
export function openPart(key, open = true) {
  if (open) S.open.add(key);
  else S.open.delete(key);
  renderResults();
}
// `toggle` does not bubble, but it can be caught on its way down.
$('#results').addEventListener(
  'toggle',
  (e) => {
    const key = e.target.dataset?.fold;
    if (!key) return;
    if (e.target.open) S.open.add(key);
    else S.open.delete(key);
  },
  true,
);
$('#results').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  switch (b.id) {
    case 'press-retry':
      return startPress();
    case 'press-replay':
      return showStage('press');
    case 'scenario-save':
      return saveScenario();
    case 'goals-open':
      return openPart('goals', !S.open.has('goals'));
    case 'tol-open':
      if (S.open.has('tolerance')) return openPart('tolerance', false);
      openPart('tolerance');
      return S.tolCheck && !S.tolCheck.stale ? undefined : runTolerance();
    case 'tol-run':
      return runTolerance();
    case 'press-save':
      if (!S.press || S.press.stale) return toast('等壓合算完再保存');
      S.pressBaseline = { summary: structuredClone(S.press.result.summary), describe: describe(S.config, S.press.settings) };
      S.open.add('baseline');
      toast('已保存壓合基準', 'ok');
      return renderResults();
    case 'save-baseline':
      S.baseline = { config: structuredClone(S.config), summary: structuredClone(S.run.summary), run: { frames: S.run.frames.map((f) => ({ t: f.t, q: f.q, output: f.output, speed: f.speed, z: f.z })), duration: S.run.duration } };
      toast('已保存目前的設定為基準', 'ok');
      renderChart();
      return renderResults();
    case 'export-report':
      return exportReport();
    case 'export-json':
      return exportConfig();
    case 'export-csv':
      return exportCsv();
    case 'export-image':
      return exportImage();
  }
});
// Tolerance inputs and a configuration file dropped into the results panel.
$('#results').addEventListener('change', async (e) => {
  const el = e.target;
  if (el.dataset.tol) {
    if (setTolerance(el)) renderLater($('#results'), renderResults);
    return;
  }
  if (el.id === 'import-config' && el.files?.[0]) {
    try {
      const data = JSON.parse(await el.files[0].text());
      if (!data?.config) throw new Error('檔案裡沒有配置（需要本工具匯出的「配置 JSON」）');
      const { problems } = readSettings(data, registry, settingDefaults()) ?? { problems: ['config 缺少可用的膠材或出膠架構'] };
      if (problems.length) throw new Error(`檔案有 ${problems.length} 個欄位不對，沒有套用（${problems.slice(0, 3).join('；')}${problems.length > 3 ? '…' : ''}）`);
      if (!applySettings(data)) throw new Error('配置無法套用，請確認是本工具匯出的檔案');
      toast(`已匯入配置${data.version && data.version !== VERSION ? `（由 v${data.version} 匯出，${fromGlassOnly(data) ? '壓合維持透明板測試，其他' : ''}新增的欄位取預設值）` : ''}`, 'ok');
    } catch (err) {
      toast(`匯入失敗：${err.message}`, 'error');
    }
    el.value = '';
  }
});
