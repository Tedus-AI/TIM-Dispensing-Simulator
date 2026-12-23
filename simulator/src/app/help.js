// Keyboard shortcuts and the help and source dialogs.
import registry from '../../../data/engineering_defaults_v0.3.json';
import { CORNER_DEFAULTS, ENDING_DEFAULT, MOTION_DEFAULTS } from '../engine.js';
import { PARAMETER_UPDATES } from '../parameters.js';
import { $, $$, esc } from './dom.js';
import { openOptimize } from './optimizer.js';
import { showStage } from './press.js';
import { openPart } from './results.js';
import { stepHistory } from './run.js';
import { closeMenus, inFocus, seekBy, setFocus } from './stage.js';
import { runTolerance } from './tolerance.js';

// Keyboard: playback, time steps, tabs and the main actions. Never while typing in a field or inside a dialog.
const SHORTCUTS = [
  ['空白鍵', '播放／暫停（用 Tab 移到按鈕上時，則是按下那個按鈕）'],
  ['← / →', '後退／前進 0.05 s（加 Shift：0.5 s）'],
  ['Home / End', '回到起點／跳到結束（3D 畫面取得焦點時 Home 為重設視角）'],
  ['1 – 5', '切換分頁：工件、膠材、路徑、收尾、壓合'],
  ['P', '看壓合過程（空白鍵或播放回到點膠機台）'],
  ['F', '畫面最大化／展開面板（按播放時自動最大化；Esc 也可展開）'],
  ['T', '公差檢查'],
  ['O', '開啟自動最佳化'],
  ['S', '開啟情境比較'],
  ['Ctrl + Z', '復原上一個設定變更'],
  ['Ctrl + Y 或 Ctrl + Shift + Z', '重做'],
  ['?', '使用說明'],
  ['Esc', '關閉視窗或選單'],
];
$('#keys-body').innerHTML = `<table class="keys"><tbody>${SHORTCUTS.map(([k, t]) => `<tr><th><kbd>${k}</kbd></th><td>${t}</td></tr>`).join('')}</tbody></table><p class="muted">在輸入欄位或視窗內打字時快速鍵不作用。</p>`;
// Space and Enter belong to a control reached with the keyboard: a focused button must do what it says. A button
// that was clicked keeps the focus too; there Space still plays, as before, instead of pressing it again.
const PRESSABLE = 'button, summary, a[href], [role="button"]';
let lastInput = 'key';
let focusBy = 'key';
document.addEventListener('pointerdown', () => (lastInput = focusBy = 'pointer'), true);
document.addEventListener('keydown', () => (lastInput = 'key'), true);
document.addEventListener('focusin', () => (focusBy = lastInput), true);
document.addEventListener('keydown', (e) => {
  if (e.target.closest('input, select, textarea, dialog') || e.altKey) return;
  if ((e.code === 'Space' || e.key === 'Enter') && focusBy === 'key' && e.target.closest(PRESSABLE)) return;
  const key = e.key.toLowerCase();
  if (e.ctrlKey || e.metaKey) {
    if (key === 'z' && !e.shiftKey) stepHistory(-1);
    else if (key === 'y' || (key === 'z' && e.shiftKey)) stepHistory(1);
    else return;
    return e.preventDefault();
  }
  const onCanvas = e.target.tagName === 'CANVAS';
  if (e.code === 'Space') $('#play').click();
  else if (e.key === 'ArrowLeft') seekBy(e.shiftKey ? -0.5 : -0.05);
  else if (e.key === 'ArrowRight') seekBy(e.shiftKey ? 0.5 : 0.05);
  else if (e.key === 'Home' && !onCanvas) seekBy(-Infinity);
  else if (e.key === 'End') seekBy(Infinity);
  else if (/^[1-5]$/.test(e.key)) $$('[data-tab]')[Number(e.key) - 1]?.click();
  else if (key === 'p') showStage('press');
  else if (key === 't') {
    openPart('tolerance');
    runTolerance();
  }
  else if (key === 'o') openOptimize();
  else if (key === 'f') setFocus(!inFocus());
  else if (e.key === 'Escape' && closeMenus()) return;
  else if (e.key === 'Escape' && inFocus()) setFocus(false);
  else if (key === 's') $('#show-scenarios').click();
  else if (e.key === '?') $('#help').click();
  else return;
  e.preventDefault();
});
const EVIDENCE = { published_typical: '原廠典型', published_rated: '原廠額定', published_limit: '原廠上限', derived: '公式／資料推導', engineering_assumption: 'AI 工程初估' };
function renderSources() {
  const updates = new Map(PARAMETER_UPDATES.map((p) => [p.id, p]));
  const original = new Map(registry.parameters.map((p) => [p.id, p]));
  const rows = [...PARAMETER_UPDATES.map((p) => ({ ...p, v1: true })), ...CORNER_DEFAULTS.map((p) => ({ ...p, v1: true })), ENDING_DEFAULT, ...MOTION_DEFAULTS, ...registry.parameters.filter((p) => !updates.has(p.id))];
  $('#source-rows').innerHTML = rows
    .map((p) => {
      const old = p.v1 && original.get(p.id);
      return `<tr class="${p.v1 ? 'v1' : ''}"><td><code>${esc(p.id)}</code>${p.v1 ? `<em class="tag tag-derived">更新</em>` : ''}</td><td>${esc(p.value)} ${esc(p.unit || '')}${old ? `<br><small>研究原值：${esc(old.value)}</small>` : ''}</td><td>${esc(EVIDENCE[p.evidence] || p.evidence)}<br><small>${esc(p.role || '控制初值')}</small></td><td>${esc(p.basis)}<br><small>${esc((p.source_refs || []).join(' / '))}</small></td></tr>`;
    })
    .join('');
}
$('#help-body').innerHTML = `
<div class="btn-row"><button class="chip-btn" id="show-keys">鍵盤快速鍵</button><button class="chip-btn" id="show-sources">參數來源與假設</button></div>
<section><h3>怎麼用</h3>
<ol class="steps">
  <li>左上輸入<b>膠量</b>（需求的倍數、mL 或 g），壓力或轉速會自動反推。需求＝熱源面積 × 組裝間隙。</li>
  <li>在「工件」「膠材」「路徑」「收尾」「壓合」五個分頁改設定。每改一次，壓合都會在背景重算，不用按鈕。</li>
  <li>右欄最上面看<b>達標或未達標</b>，下面是溫升、覆蓋率、膠層厚度、溢膠、壓合時間。目標可以按「改目標」修改。</li>
  <li>中央左上切換「點膠機台」和「壓合結果」。覺得不錯就按「存成情境」，再到「情境比較」一起比。</li>
</ol></section>
<section><h3>設定</h3>
<ul class="steps">
  <li><b>換圖樣時維持膠量</b>：勾選時，換圖樣、間距、內縮或出膠架構，都會自動調壓力（P300 調轉速）讓膠量不變；到極限才改移動速度，並用訊息告訴你。改熱源尺寸或間隙不會自動調，膠量列會出現「調回」按鈕。</li>
  <li><b>換膠材</b>：先列出「現在」「整組換」「只換膠材」三種結果再決定。整組換會一起換間隙（Tputty 0.5 mm、Tgrease 0.05 mm）、針嘴、離面高度、速度和膠量。用實測校正過的數值會保留。</li>
  <li><b>用實測校正</b>：「膠材」分頁可用秤重校正出膠量；「壓合」分頁可用一顆膠點壓在透明板上，校正稠度或降伏應力。沒有校正前，絕對數值不能直接當真。</li>
  <li><b>膠溫</b>：膏體越熱越稀。氣壓式的出膠量對溫度很敏感（每 °C 約 Tgrease 10%、Tputty 6%，活化能為 AI 初估），P300 是容積計量，不受影響。</li>
  <li><b>加壓板</b>：「實際組裝」的壓板就是元件，膠一出元件邊緣就不再受壓，堆成圓角膠條；沒有算膠條回推的阻力，也沒有算膠碰到旁邊零件或 PCB。「透明板測試」的壓板比膠大，用來和透明板實測比對。兩種的溢膠和壓合時間不要直接互比。</li>
  <li><b>復原與保存</b>：每次改設定都記一步，可按 Ctrl+Z 復原。設定自動存在這台電腦的瀏覽器；要帶走請用右欄「匯出與匯入」的配置 JSON。</li>
</ul></section>
<section><h3>結果怎麼看</h3>
<ul class="steps">
  <li><b>達標</b>：覆蓋率、溢膠、膠層都符合目標；有設溫升或壓合時間上限時也要符合。膠層一定要壓到墊片：保壓時間不夠或壓合力推不動時，就算覆蓋和溢膠合格也不算達標。</li>
  <li><b>溢膠</b>：沿熱源整圈邊緣量膠往外多遠，判定用「95% 的溢膠邊緣都在這個距離以內」的值，最遠的一點另外列。</li>
  <li><b>壓合時間前面的「約」</b>：膠圍住一大片空氣時（例如外框），空氣會撐住壓板，時間取決於空氣何時衝破，只能看數量級。</li>
  <li><b>公差檢查</b>：壓三次：標稱、膠少又間隙大（覆蓋和熱阻最差）、膠多又間隙小（溢膠最多、最難壓到墊片）。公差留空時自動：膠量氣壓式 ±10%、P300 ±3%（AI 初估），間隙 ±10%。</li>
  <li><b>大熱源</b>：先用粗網格給初步結果，標「細算中」，細網格算完再更新。</li>
  <li><b>需要注意</b>：需要調整設定的項目。模型沒有算到的部分在「細節」的「模型界線」。</li>
</ul></section>
<section><h3>自動最佳化</h3>
<ul class="steps">
  <li>搜尋在膠量與間隙公差內都達標、膠量最少（或溫升最低）的設定。每個變數可選「固定」或「搜尋」，膠量一定會搜尋；針嘴和速度選自動時，會挑鋪得出膠量、膠條最接近針嘴大小的組合。</li>
  <li>針嘴會碰到膠的結果不採用；離面高度選「自動上調」時，會每次提高 1 mm 直到不碰。</li>
  <li>越精細越慢。搜尋中可以停止，會保留已完成的部分，但「未複核」的不能當最後建議。套用時，網格會設成那一列用的網格。</li>
  <li>判定欄每種結果的意思，寫在最佳化視窗最下方。</li>
</ul></section>
<section><h3>模型算了什麼</h3>
<ul class="steps">
  <li><b>出膠</b>：膏體越快剪切越稀，所以氣壓式的出膠量約隨壓力的 2.5 次方、針頭內徑的 5.5 次方增加；起膠和關膠有延遲。</li>
  <li><b>膠形</b>：針嘴低於膠的自然高度時，膠被壓扁變寬；路徑重複經過的地方會疊高。針嘴碰到膠會提醒，但沒有算膠沾在針上被帶走或牽絲。</li>
  <li><b>壓合</b>：以定力壓到墊片，膠越薄流得越慢，最後一段最花時間；被圍住的空氣會壓縮、移動、排出。</li>
  <li><b>曲線</b>：退離完成後的灰色區域只是把關膠後的尾膠算完，不是機台在等；週期以「動作完成」計。</li>
</ul></section>
<p class="muted">零件都以 mm 真實比例繪製；設備外形依公開尺寸，細部與管路為示意。所有結果是工程假設，沒有經過實機校準，用來縮小試驗範圍和比較方案，不能取代透明板或首件驗證。</p>`;
$('#show-keys').onclick = () => $('#keys-dialog').showModal();
$('#show-sources').onclick = () => {
  renderSources();
  $('#sources-dialog').showModal();
};
$('#help').onclick = () => $('#help-dialog').showModal();
$$('[data-close]').forEach((b) => (b.onclick = () => b.closest('dialog').close()));
$$('dialog').forEach((d) => d.addEventListener('click', (e) => e.target === d && d.close()));
