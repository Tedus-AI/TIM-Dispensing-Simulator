// Right column: results of the current settings.
import registry from '../../../data/engineering_defaults_v0.3.json';
import { VERSION } from '../engine.js';
import { limited } from '../goals.js';
import { beadMatch, metricsOf, needleLabel } from '../optimize.js';
import { plateOf } from '../overflow.js';
import { readSettings } from '../settings-check.js';
import { stackedBead } from '../stacking.js';
import { ICONS } from '../ui/template.js';
import { goalsText, OVERFLOW_TEXT, PLATE_NAMES } from '../ui/verdicts.js';
import { $, esc, fmt, tip, toast } from './dom.js';
import { requiredMl } from './dose.js';
import { download, exportCsv, exportImage, exportRecord, exportReport } from './exports.js';
import { gaugeNear } from './fields.js';
import { renderLater, verdict } from './goals.js';
import { animatePress, runPress } from './press.js';
import { applySettings, describe, fromGlassOnly, pcp, settingDefaults } from './run.js';
import { saveScenario } from './scenarios.js';
import { renderChart } from './stage.js';
import { AIR_MODE_SHORT, S } from './state.js';
import { runTolerance, setTolerance, toleranceHtml } from './tolerance.js';

function kpi(label, value, unit, hint = '', cls = '', note = '') {
  return `<div class="kpi ${cls}"><span>${label}${tip(note)}</span><b>${value}<small>${unit}</small></b>${hint ? `<em>${hint}</em>` : ''}</div>`;
}
// What the stretch ratio means, shared by the result card and the optimiser table.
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
// Nozzle vs bead: bore area ÷ laid bead cross-section (≈1 lays a round bead about the nozzle's size).
function beadKpi(run) {
  const b = beadMatch(run);
  if (b.speedRatio === null) return '';
  const bad = b.state !== 'ok';
  const what = b.state === 'stretched' ? '被拉細' : b.state === 'piled' ? '堆疊' : '良好';
  return `<div class="kpi wide ${bad ? 'warn' : ''}"><span>針嘴與膠條${tip(beadTipText(b, run.config.diameter))}</span><b>×${fmt(b.speedRatio, 2)}<small>${what}</small></b><em>匹配內徑約 ${fmt(b.matchedId, 2)} mm${gaugeNear(b.matchedId) ? ` ≈ ${gaugeNear(b.matchedId)}` : ''}（目前 ${needleLabel(run.config.diameter)}）</em></div>`;
}
// Where stacked glue stands highest, in words.
const STACK_WHERE = { centre: '中心', vertex: '轉角或尖端', path: '路徑上', point: '膠點', none: '' };
// What it means when the needle tip meets glue of an earlier pass, for the card, the warnings and the
// optimiser table. `st` is stackedBead(run) (or the optimiser's copy of it).
export const stackText = (st, standoff) =>
  `重複經過的地方膠會疊起來，${STACK_WHERE[st.contactWhere || st.where] || '路徑上'}疊到針嘴高度（針嘴離面 ${fmt(standoff, 1)} mm），針嘴碰到前一道膠：新出的膠被針嘴壓扁往兩側攤開，高出針嘴的膠被推到旁邊，最高約 ${fmt(st.maxHeight, 2)} mm。這些已算進 3D 膠形與壓合；沒算的是針頭沾膠，沾上的膠可能被拖走、牽絲或之後掉落。可提高針距、改用不重複走的圖樣，或減少膠量。`;
// Bead (dot) shape against the nozzle height: free, pressed flat to the standoff, burying the nozzle, or
// glue stacked by passes that come back over it standing above the nozzle.
function shapeKpi(s, c, run) {
  const st = run ? stackedBead(run) : null;
  const buried = s.maxHeight > c.standoff + 1e-9;
  const contact = Boolean(st?.contact);
  const what = c.mode === 'point' ? '膠點' : '膠條';
  const stacked = st?.overlap && !contact ? `\n重複經過的地方膠會疊起來：最高約 ${fmt(st.maxHeight, 2)} mm（${STACK_WHERE[st.where]}），仍低於針嘴離面 ${fmt(c.standoff, 1)} mm；3D 膠形與壓合都已算進疊膠。` : '';
  const [hint, title] = buried
    ? [`埋針 · 針距 ${fmt(c.standoff, 1)}`, `${what}高 ${fmt(s.maxHeight, 2)} mm 高於針嘴離面 ${fmt(c.standoff, 1)} mm：針嘴埋在膠裡，易拖膠、沾針。提高針距或減少每 mm 膠量。`]
    : contact
      ? [`疊到針嘴 · 針距 ${fmt(c.standoff, 1)}`, `單一趟${what}高 ${fmt(s.maxHeight, 2)} mm。${stackText(st, c.standoff)}`]
      : s.flattened
        ? [`已壓平 · 針距 ${fmt(c.standoff, 1)}`, `${what}自然高度約 ${fmt(s.freeHeight, 2)} mm，被針嘴壓成 ${fmt(c.standoff, 1)} mm 高並變寬；膠量不變。${stacked}`]
        : [`針距 ${fmt(c.standoff, 1)} mm`, `${what}以自然形狀堆在面上（自然高度低於針嘴離面高度）。${stacked}`];
  return kpi('膠高 / 寬', `${fmt(s.maxHeight, 2)} / ${fmt(s.maxWidth, 1)}`, 'mm', hint, buried || contact ? 'warn' : '', title);
}
function pressKpis(pr) {
  if (!pr) return '';
  const air = pr.airMode === 'compressible';
  const bubbles = air
    ? kpi('氣泡留下', `${pr.remaining}`, '個', pr.sealed ? `封住 ${pr.sealed} 次 · 排出 ${pr.vented} 次${pr.peakBubbleKPa ? ` · 壓合中最高 ${fmt(pr.peakBubbleKPa, 0)} kPa` : ''}` : '壓合過程沒有封住空氣', pr.remaining ? 'warn' : 'good')
    : kpi('氣泡', '—', '', pr.airMode === 'rigid' ? '剛性牆：封住即凍結' : '假設全部排出');
  const relax = air
    ? kpi('靜置回脹', fmt(pr.relaxTime, pr.relaxTime < 10 ? 1 : 0), 's', pr.volumeRatio != null ? `剩餘氣泡 = 1 atm 體積 ${fmt(pr.volumeRatio * 100, 0)}%${pr.settled ? '' : ' · 仍在回脹'}` : '無剩餘氣泡', pr.settled ? '' : 'warn')
    : kpi('靜置回脹', '—', '', '此模式不計');
  const stop = pr.stalled
    ? kpi(pr.stalled === 'yield' ? '壓不到墊片' : '保壓結束', fmt(pr.finalGapMm, 3), 'mm', `${pr.stalled === 'yield' ? `${pr.airHeld ? '封住的空氣與降伏應力' : '降伏應力'}撐住 ${fmt(pr.forceKgf, 1)} kgf` : `${fmt(pr.pressTime, 0)} s 時的膠層厚度`} · 熱阻以此計算`, 'warn')
    : kpi('壓到墊片', `${pr.airHeld ? '約 ' : ''}${fmt(pr.pressTime, pr.pressTime < 10 ? 1 : 0)}`, 's', pr.airHeld ? `只看數量級：封住的空氣最多撐住 ${fmt(pr.airShare * 100, 0)}% 的力，衝破後才壓得下去` : `最大 ${fmt(pr.peakForceKgf ?? pr.forceKgf, 1)} / ${fmt(pr.forceKgf, 1)} kgf · 座落 ${fmt(pr.seatPressureKPa, 0)} kPa`, pr.airHeld ? 'warn' : '');
  return `<div class="kpis three">
    ${stop}
    ${bubbles}
    ${relax}
  </div>`;
}
/** What the overflow figure on the card stands for, with this result's own numbers. */
const overflowNote = (p) =>
  `${OVERFLOW_TEXT}\n這次：95% 的邊緣在 ${fmt(p.squeezeOutMm, 2)} mm 以內，最遠的一點 ${fmt(p.squeezeOutMaxMm, 2)} mm，熱源外共 ${fmt(p.outsideMl, 3)} mL。${
    p.plate === 'part' ? `\n實際組裝：擠出的膠當作貼著元件側面的四分之一圓膠條，溢出就是它往外的寬度；膠條最高約 ${fmt(p.filletHeightMm, 2)} mm（從工件面算起）。` : '\n透明板測試：膠在熱源外仍是間隙厚的一層膜，溢出是膜的邊緣。'
  }`;
export function renderResults() {
  const run = S.run;
  const c = S.config;
  const s = run.summary;
  const e = run.ending;
  const h = S.heat;
  const required = requiredMl(h);
  const p = S.press?.result.summary;
  const stale = S.press?.stale;
  const ratio = e.endToMiddleRatio;
  // Against the goals set in the scenario and optimiser windows, like every other verdict (v3.2).
  const coverClass = (v) => (v >= S.goals.coverage ? 'good' : v >= S.goals.coverage - 15 ? 'warn' : 'bad');
  const ring = (pct) => {
    const r = 34;
    const L = 2 * Math.PI * r;
    return `<svg viewBox="0 0 84 84" class="ring ${coverClass(pct)}"><circle cx="42" cy="42" r="${r}" class="track"/><circle cx="42" cy="42" r="${r}" class="val" stroke-dasharray="${(Math.min(100, pct) / 100) * L} ${L}" transform="rotate(-90 42 42)"/><text x="42" y="46" text-anchor="middle">${fmt(pct, 1)}%</text></svg>`;
  };
  const pile = stackedBead(run);
  // What needs a change of settings comes first; what the model leaves out is folded away below it.
  const pressed = S.press && !stale ? S.press.result : null;
  const issues = [...(pile.contact ? [stackText(pile, c.standoff)] : []), ...(run.issues || []), ...(pressed?.issues || [])];
  const flagged = new Set(issues);
  const notes = [...run.warnings, ...(pressed?.warnings || [])].filter((w) => !flagged.has(w));
  $('#results').innerHTML = `
  <section class="card-sec">
    <div class="sec-head"><span class="eyebrow">完整試驗預估</span><span class="pill">${esc(c.profile)}</span></div>
    <div class="hero"><b>${fmt(s.deposited, 3)}</b><span>mL 工件沉積</span><em>${fmt(s.deposited * c.density, 3)} g · 出口總計 ${fmt(s.output, 3)} mL</em></div>
    <div class="kpis">
      ${kpi('熱源需求比', fmt(required > 0 ? s.deposited / required : 0, 2), '×', `需 ${fmt(required, 3)} mL`, required > 0 && s.deposited / required < 1 ? 'bad' : '')}
      ${kpi('開膠時間', fmt(run.gate, 2), 's', `動作完成 ${fmt(e.motionEnd, 2)} s`)}
      ${shapeKpi(s, c, run)}
      ${kpi('末段 / 中段', ratio === null ? '—' : fmt(ratio, 2), '×', '', ratio !== null && (ratio < 0.5 || ratio > 1.5) ? 'warn' : '', '路徑末段與中段的每 mm 膠量比，看收尾是否堆膠（>1）或欠膠（<1）；0.5–1.5 為 AI 初估的比較帶。')}
      ${beadKpi(run)}
    </div>
  </section>
  <section class="card-sec press-sec">
    <div class="sec-head"><span class="eyebrow">壓合 · 熱阻估算${tip('以完整試驗的沉積分布，估算以定力壓到墊片後的覆蓋、夾氣、溢膠與熱阻（未經實測校準）。壓板用元件大小（實際組裝）還是比膠大的透明板，和其他壓合條件一起在「⑤ 壓合」分頁設定。')}</span>${S.press ? `<span class="pill ${stale ? 'pill-warn' : ''}">${stale ? '設定已變更' : `${PLATE_NAMES[plateOf(S.press.settings)]} · ${fmt(S.press.settings.gap, 2)} mm`}</span>` : ''}</div>
    ${
      p && !stale
        ? `<div class="press-grid">${ring(p.coveredPercent)}<div class="press-sum"><b>熱源等效覆蓋</b><span>沉積 ${fmt(p.depositedMl, 3)} mL = 間隙體積 ${fmt(p.volumeRatio, 2)}×</span><span>${esc(p.material)} · k ${p.thermal.conductivity} W/m·K</span><span>夾氣：${AIR_MODE_SHORT[S.press.settings.airMode]}</span></div></div><p class="goal-line">${verdict(metricsOf(run, S.press.result))}<span>目標：${esc(goalsText(S.goals))}${tip('在「情境比較」或「自動最佳化」視窗可以改目標，改了這裡就跟著重新判定。')}</span></p><div class="kpis">
          ${kpi('夾氣區', p.voidCount, '處', p.voidCount ? `${fmt(p.voidAreaMm2, 1)} mm² · ${fmt(p.voidPercent, 1)}%` : '未偵測到', p.voidCount ? 'bad' : 'good')}
          ${kpi('溢出熱源', fmt(p.squeezeOutMm, 1), 'mm', `最遠 ${fmt(p.squeezeOutMaxMm, 1)} mm`, p.squeezeOutMm > S.goals.overflow ? 'warn' : '', overflowNote(p))}
          ${kpi('TIM 溫升', fmt(p.thermal.rise, 2), '°C', `滿覆蓋 ${fmt(p.thermal.idealRise, 2)} °C @ ${fmt(p.thermal.power, 0)} W`, p.thermal.rise > p.thermal.idealRise * 1.1 || (limited(S.goals.rise) && p.thermal.rise > S.goals.rise) ? 'warn' : '')}
          ${kpi('熱阻', fmt(p.thermal.resistance, 4), 'K/W', `θ ${fmt(p.thermal.impedanceCm2, 3)} °C·cm²/W`)}
        </div>
        ${pressKpis(p.press)}
        <div class="press-actions"><button class="chip-btn" id="press-replay">${ICONS.play}重播壓合</button><button class="chip-btn" id="press-save">保存壓合基準</button><button class="chip-btn" id="scenario-save">${ICONS.save}存成情境</button></div>
        ${toleranceHtml()}
        ${S.pressBaseline ? `<div class="compare-box"><b>壓合基準 → 目前</b><p>覆蓋 ${fmt(S.pressBaseline.summary.coveredPercent, 1)}% → ${fmt(p.coveredPercent, 1)}%　夾氣 ${S.pressBaseline.summary.voidCount} → ${p.voidCount}　溫升 ${fmt(S.pressBaseline.summary.thermal.rise, 2)} → ${fmt(p.thermal.rise, 2)} °C</p><small>${esc(S.pressBaseline.describe)}</small></div>` : ''}`
        : `<div class="cta">${stale ? '<p>熱源或點膠設定已變更，請重新模擬。</p>' : ''}<button class="primary" id="press-cta">${ICONS.press}<span>模擬壓合</span></button><button class="secondary" id="scenario-save-cta">${ICONS.save}<span>存成情境（自動壓合）</span></button></div>`
    }
  </section>
  <section class="card-sec">
    <div class="sec-head"><span class="eyebrow">即時帳目</span><span class="pill mono" id="led-t">t = 0.000 s</span></div>
    <dl class="ledger">
      <div><dt>TCP X / Y / Z</dt><dd id="led-xyz"></dd></div>
      <div><dt>移動速度</dt><dd id="led-v"></dd></div>
      <div><dt>膠筒剩餘</dt><dd id="led-rem"></dd></div>
      <div><dt>工件沉積</dt><dd id="led-dep"></dd></div>
      <div><dt>離面後出膠（形狀未定）</dt><dd id="led-off"></dd></div>
      ${pcp() ? '<div><dt>PCP 暫存 / 回收</dt><dd id="led-pend"></dd></div>' : ''}
      <div><dt>預填固定持膠</dt><dd id="led-fixed"></dd></div>
      <div><dt>體積對帳誤差</dt><dd id="led-bal"></dd></div>
    </dl>
  </section>
  <section class="card-sec">
    <div class="sec-head"><span class="eyebrow">收尾時序</span></div>
    <ol class="timeline">
      <li class="off"><b>${fmt(e.commandOff, 3)} s</b>關膠指令</li>
      <li class="arrive"><b>${fmt(e.movementEnd, 3)} s</b>到達終點</li>
      <li class="lift"><b>${fmt(e.liftStart, 3)} s</b>開始抬針</li>
      <li class="exit"><b>${fmt(e.motionEnd, 3)} s</b>退離完成</li>
    </ol>
    <p class="note inline-note">停移後流出 ${fmt(e.afterStopVolume * 1000, 2)} µL（${fmt(e.afterStopPercent, 1)}%）${tip(`針嘴停止移動後仍流出的膠。其中離開工件表面後的 ${fmt(s.offSurface * 1000, 2)} µL 形狀不定，只記帳、不加入膠形。${pcp() && e.reverseStart !== null ? `PCP 反轉回收暫存 ${fmt(s.recovered * 1000, 2)} µL。` : ''}`)}</p>
  </section>
  <section class="card-sec issues ${issues.length ? '' : 'clear'}">
    <div class="sec-head"><span class="eyebrow">${ICONS.alert}需要注意${tip('這些項目建議調整設定後再看結果（例如埋針、膠條被拉細、壓不到墊片、熱源內夾氣）。模型本身沒算到的部分列在下方「模型界線」。')}</span><span class="count ${issues.length ? '' : 'zero'}">${issues.length}</span></div>
    ${issues.length ? issues.map((w) => `<p>${esc(w)}</p>`).join('') : `<p class="none">${pressed ? '點膠與壓合' : '點膠'}設定沒有需要處理的項目${pressed ? '' : '；壓合後會再檢查夾氣、膠層與溢膠'}。</p>`}
  </section>
  <details class="card-sec warnings"><summary><span class="eyebrow">模型界線與說明</span><span class="count">${notes.length}</span></summary>${notes.map((w) => `<p>${esc(w)}</p>`).join('')}</details>
  <section class="card-sec">
    <div class="sec-head"><span class="eyebrow">基準比較${tip('保存基準後再調整參數，可比較沉積量與配置差異；流量曲線會疊上基準。')}</span><button class="chip-btn" id="save-baseline">保存目前為基準</button></div>
    ${baselineHtml()}
  </section>
  <section class="card-sec exports">
    <div class="sec-head"><span class="eyebrow">匯出與匯入${tip('報告：一頁 HTML，含目前設定、結果、壓合與公差檢查、3D 畫面，可列印成 PDF。\n配置 JSON：完整設定與來源，可用「匯入配置」讀回。\n結果 CSV：每 10 ms 的時間序列。')}</span></div>
    <div class="export-row">
      <button class="chip-btn" id="export-report">${ICONS.report}報告</button>
      <button class="chip-btn" id="export-json">${ICONS.download}配置 JSON</button>
      <button class="chip-btn" id="export-csv">${ICONS.download}結果 CSV</button>
      <button class="chip-btn" id="export-image">${ICONS.download}畫面 PNG</button>
      <label class="chip-btn">${ICONS.upload}匯入配置<input type="file" id="import-config" accept=".json,application/json" hidden></label>
    </div>
  </section>
`;
}
function baselineHtml() {
  const b = S.baseline;
  if (!b) return '';
  const d = S.run.summary.deposited - b.summary.deposited;
  const changed = Object.keys(S.config).filter((k) => typeof S.config[k] !== 'object' && S.config[k] !== b.config[k]);
  for (const k of new Set([...Object.keys(S.config.pathSettings || {}), ...Object.keys(b.config.pathSettings || {})]))
    if (S.config.pathSettings?.[k] !== b.config.pathSettings?.[k]) changed.push('pathSettings.' + k);
  const val = (cfg, k) => (k.startsWith('pathSettings.') ? (cfg.pathSettings?.[k.slice(13)] ?? '—') : cfg[k]);
  return `<div class="compare-box"><div class="delta"><span>${fmt(b.summary.deposited, 3)} → ${fmt(S.run.summary.deposited, 3)} mL</span><b class="${d >= 0 ? 'up' : 'down'}">${d >= 0 ? '+' : ''}${fmt(d, 3)} mL</b></div>
    <details><summary>${changed.length ? `${changed.length} 個欄位不同` : '與基準配置相同'}</summary>${changed.map((k) => `<p><code>${esc(k)}</code> ${esc(val(b.config, k))} → ${esc(val(S.config, k))}</p>`).join('') || '<p>無</p>'}</details></div>`;
}
$('#results').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  switch (b.id) {
    case 'press-cta':
      return runPress();
    case 'press-replay':
      return animatePress(true);
    case 'scenario-save':
    case 'scenario-save-cta':
      return saveScenario();
    case 'press-save':
      S.pressBaseline = { summary: structuredClone(S.press.result.summary), describe: describe(S.config, S.press.settings) };
      toast('已保存壓合基準', 'ok');
      return renderResults();
    case 'save-baseline':
      S.baseline = { config: structuredClone(S.config), summary: structuredClone(S.run.summary), run: { frames: S.run.frames.map((f) => ({ t: f.t, q: f.q, output: f.output, speed: f.speed, z: f.z })), duration: S.run.duration } };
      toast('已保存完整試驗結果為基準', 'ok');
      renderChart();
      return renderResults();
    case 'tol-run':
      return runTolerance();
    case 'export-report':
      return exportReport();
    case 'export-json':
      return download(JSON.stringify(exportRecord(), null, 2), 'TIM_工程假設_試驗配置.json', 'application/json');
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
