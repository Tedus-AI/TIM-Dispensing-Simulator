// Keyboard shortcuts and the help and source dialogs.
import registry from '../../../data/engineering_defaults_v0.3.json';
import { CORNER_DEFAULTS, ENDING_DEFAULT, MOTION_DEFAULTS } from '../engine.js';
import { PARAMETER_UPDATES } from '../parameters.js';
import { $, $$, esc } from './dom.js';
import { openOptimize } from './optimizer.js';
import { runPress } from './press.js';
import { stepHistory } from './run.js';
import { inFocus, seekBy, setFocus } from './stage.js';
import { S } from './state.js';
import { runTolerance } from './tolerance.js';

// Keyboard: playback, time steps, tabs and the main actions. Never while typing in a field or inside a dialog.
const SHORTCUTS = [
  ['空白鍵', '播放／暫停（用 Tab 移到按鈕上時，則是按下那個按鈕）'],
  ['← / →', '後退／前進 0.05 s（加 Shift：0.5 s）'],
  ['Home / End', '回到起點／跳到結束（3D 畫面取得焦點時 Home 為重設視角）'],
  ['1 – 5', '切換分頁：熱源工件、膠材設備、路徑、收尾、壓合'],
  ['P', '模擬壓合'],
  ['F', '畫面最大化／展開面板（按播放時自動最大化；Esc 也可展開）'],
  ['T', '公差檢查（已壓合時）'],
  ['O', '開啟自動最佳化'],
  ['S', '開啟情境比較'],
  ['Ctrl + Z', '復原上一個設定變更'],
  ['Ctrl + Y 或 Ctrl + Shift + Z', '重做'],
  ['?', '使用說明'],
  ['Esc', '關閉視窗'],
];
$('#keys-body').innerHTML = `<table class="keys"><tbody>${SHORTCUTS.map(([k, t]) => `<tr><th><kbd>${k}</kbd></th><td>${t}</td></tr>`).join('')}</tbody></table><p class="muted">在輸入欄位或視窗內打字時快速鍵不作用。</p>`;
$('#show-keys').onclick = () => $('#keys-dialog').showModal();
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
  else if (key === 'p') runPress();
  else if (key === 't' && S.press && !S.press.stale) runTolerance();
  else if (key === 'o') openOptimize();
  else if (key === 'f') setFocus(!inFocus());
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
      return `<tr class="${p.v1 ? 'v1' : ''}"><td><code>${esc(p.id)}</code>${p.v1 ? `<em class="tag tag-derived">v${p.since || '1.0'} 更新</em>` : ''}</td><td>${esc(p.value)} ${esc(p.unit || '')}${old ? `<br><small>原 v0.3：${esc(old.value)}</small>` : ''}</td><td>${esc(EVIDENCE[p.evidence] || p.evidence)}<br><small>${esc(p.role || '控制初值')}</small></td><td>${esc(p.basis)}<br><small>${esc((p.source_refs || []).join(' / '))}</small></td></tr>`;
    })
    .join('');
}
$('#help-body').innerHTML = `
<ol class="steps">
  <li><b>① 熱源工件</b>：輸入元件接觸面的形狀、尺寸、位置、組裝間隙（墊片高度）與功耗；它們決定膠量需求（熱源面積 × 間隙）與「依熱源」路徑。點膠平板的尺寸與 STL／GLB 匯入收在同頁的「工件」群組。</li>
  <li><b>② 膠材設備</b>：選膠材（Tputty 910／Tgrease 2500）與架構（R75 氣壓／P300 PCP），設定壓力或轉速、針嘴內徑與響應參數。針頭以 G 數（規格號數，整數，數字越大越細）稱呼：可在「針頭規格」直接選，會自動填入內徑；也可自行輸入內徑，旁邊的 ? 有 G 數對照表。「用實測出膠量校正」：原地連續出膠一段時間後秤重，輸入重量與時間，模型的出膠量就會對齊實測；再填一組不同壓力的量測，會一併擬合膏體的剪切變稀程度。</li>
  <li><b>剪切變稀（v2.0）</b>：導熱膏、putty 這類高填充膏體越快剪切越稀。針嘴內剪切率高，實際黏度遠低於資料表的 Brookfield 黏度，所以出膠量隨壓力約以 2.5 次方、隨針頭內徑約以 5.5 次方增加（不是牛頓流體的 1 次方與 4 次方）。壓合用同一條流變：一開始壓得快，越接近墊片膠流越慢、黏度越高，最後一段最花時間。</li>
  <li><b>③ 路徑</b>：依熱源選中心線／N／蛇形／螺旋／米字形／外框，或直線、單點（米字形：從中心往四角與四邊各畫一條再回中心，空氣較易往外排）；設定速度、加速度、起點出膠等待（機台的 Feed On Delay）與針嘴離面高度。圓弧路徑（圓螺旋、圓外框）的速度受向心加速度限制（v² ÷ 半徑 ≤ 加速度，v3.0）。針嘴低於膠的自然高度時，膠被壓成針距高度並變寬（膠量不變）；過低會埋針。</li>
  <li><b>④ 收尾</b>：提前關膠、停留、抬針與回退、PCP 反轉。</li>
  <li><b>⑤ 壓合</b>：加壓板（實際組裝／透明板測試）、壓合力、下降速度、夾氣處理（可壓縮／剛性牆／全排出）、稠度 K 與剪切變稀指數 n（預設與出膠相同）、降伏應力、靜置時間與估算網格。</li>
  <li><b>膠量列（左上，固定顯示）</b>：顯示需求、目前沉積與比值。輸入目標（× 需求、mL 或 g）後按「套用」：線與圖樣預設「調壓力（P300 調轉速），到極限才改速度」，也可選只調速度；單點預設調開膠時間，也可選調壓力。</li>
  <li><b>播放</b>：空白鍵播放／暫停，← → 前後移動 0.05 s；拖曳時間軸或點曲線跳到該時刻，游標在曲線上移動會顯示當時的數值；時間軸上的標記可跳到關膠、到位、抬針、退離。完整快速鍵見右上的鍵盤圖示。</li>
  <li><b>復原與自動保存（v3.0）</b>：每次變更設定都會記一步，右上的箭頭或 Ctrl+Z／Ctrl+Y 可復原、重做。設定會自動存在這台電腦的瀏覽器，下次開啟接著用；結果卡最下方可匯出「配置 JSON」，也能用「匯入配置」讀回。</li>
  <li><b>膠溫（v3.0）</b>：膠材設備頁的「膠溫」。膏體越熱越稀；氣壓式的出膠量對溫度很敏感（Tgrease 約每 °C 10%、Tputty 約 6%，活化能為 AI 初估），P300 容積式不受影響。壓合也用同一個溫度。</li>
  <li><b>公差檢查（v3.0）</b>：壓合後在結果卡輸入膠量公差（±%）與間隙公差（±mm），會壓三次：標稱、「膠少・間隙大」看覆蓋與熱阻最差的情況，「膠多・間隙小」看溢膠最多、也最難壓到墊片的情況，並和目標比較。改了目標會立刻重新判定，不用重壓。</li>
  <li><b>目標（v3.2）</b>：「情境比較」和「自動最佳化」最上面的目標共用一份：覆蓋率、溢膠上限，加上可以不填的溫升上限與壓合時間上限。另外一律要求<b>膠層壓到墊片</b>：保壓時間不夠或壓合力推不動時，膠層會停在比間隙厚的地方，熱阻變高，就算覆蓋和溢膠都合格也不算達標。結果卡、公差檢查、情境比較、最佳化結果和報告都用同一份目標判定，改了就全部一起重算。</li>
  <li><b>加壓板（v3.3）</b>：壓合頁可選兩種。<b>實際組裝</b>（新設定的預設）：壓板就是元件，和熱源一樣大；膠出了元件邊緣就不再受壓，堆成貼著元件側面的四分之一圓膠條，溢膠由擠出的體積換算。沒有算膠條回推的阻力，也沒有算膠碰到旁邊零件或 PCB，壓合時間是偏快的估計；膠條比 1 mm 高時會提醒和元件高度比對。<b>透明板測試</b>：壓板比膠大，膠在熱源外仍被夾著，用來和透明板實測比對。v3.2 以前存的設定、情境與配置檔讀回來都維持透明板測試，存下的數字不會改；重新模擬時，溢出改用下一條的新算法。</li>
  <li><b>溢膠的算法（v3.3）</b>：沿熱源整圈邊緣量膠往外多遠，列兩個數字：<b>95% 的溢膠邊緣以內的距離</b>（目標用它判定，不會因為一格網格而跳動）和<b>最遠的一點</b>。v3.2 以前記的是最遠一格的中心。</li>
  <li><b>公差（v3.3）</b>：公差檢查和自動最佳化共用同一組公差。膠量公差留空時依設備自動（氣壓式 ±10%、P300 ±3%，AI 初估）；間隙公差留空時取間隙的 10%。最佳化找膠量窗口時，下限在「間隙最大」、上限在「間隙最小」的情況找，兩端都過關才算達標。</li>
  <li><b>用透明板校正壓合（v3.0）</b>：壓合頁的「用透明板實測校正壓合」。點一顆膠、秤重、用已知的力壓一段時間、量攤開的直徑，就能反推壓合用的稠度 K 或降伏應力，壓合時間與「壓不壓得到墊片」才有依據。</li>
  <li><b>需要注意／模型界線（v3.0）</b>：結果卡把需要調整設定的項目（埋針、膠條被拉細、壓不到墊片、熱源內夾氣…）列在「需要注意」，模型沒算到的部分收在「模型界線與說明」。</li>
  <li><b>報告（v3.0）</b>：結果卡最下方「報告」匯出一頁 HTML（設定、結果、壓合、公差檢查與 3D 畫面），用瀏覽器開啟後可列印成 PDF。</li>
  <li><b>模擬壓合</b>：結果卡的「模擬壓合」顯示元件（或透明板）以定力壓到墊片、膠膜擴散、溢出的膠、氣泡壓縮／遷移／排出與靜置後回脹；可切換「前緣時序」著色。封住大片空氣時（例如外框），空氣會撐住壓板，壓合時間前面加「約」，只能看數量級。</li>
  <li><b>上方工具列</b>：「自動最佳化」搜尋在膠量與間隙公差內都達標、膠量最少（或溫升最低，可選）的設定；搜尋後才改目標、公差、排序或週期上限時，結果會照新的條件重新判定並標示「需重新搜尋」的列；膠量相差 3% 以內時，最差溢膠離上限的距離在計算誤差之內的標「邊緣達標」、排在後面，其餘選膠條較好、週期較短、壓力有調整餘裕的。「情境比較」一次比較所有存下的情境。</li>
  <li><b>搜尋變數</b>：自動最佳化的「搜尋變數」表裡，每個變數都可選「固定（用目前設定）」或「搜尋」——圖樣種類（蛇形、螺旋、米字形、N 形、外框、單點、中心線，可勾選）、路徑間距、邊界內縮、螺旋起點（外向內／中心向外）、移動速度；範圍留空為自動，也可自己輸入。膠量一定搜尋。表下方顯示總組合數；每種圖樣的最佳組都會找膠量窗口並複核，方便比較。</li>
  <li><b>針嘴與速度自動選</b>：針嘴選「自動」、速度選「搜尋」時，每組幾何先算好要用哪支針嘴、多快：在壓力（轉速）範圍內鋪得出整個膠量範圍、膠條最接近針嘴大小、週期不超過週期上限（未設定時以 30 s 為參考）。壓合結果主要由圖樣決定、幾乎不受速度與針嘴影響，所以速度不增加組數。出不了需要的膠量時，表格會標「設備上限 x×」，說明是針嘴、壓力或速度卡住。</li>
  <li><b>針嘴離面高度（v3.1）</b>：自動最佳化把「針嘴碰到膠」當成不能用的結果——一趟的膠高於針嘴（埋針），或路徑重複經過時碰到前一趟疊起來的膠。搜尋變數表的「針嘴離面高度」預設「自動上調」：會碰到就把針嘴每次提高 1 mm 重算，直到不碰為止，膠條欄會寫出調到幾 mm；選「固定」則會碰到的結果判為「碰針」。調得比膠條自然高度的 2 倍還高時，膠會先懸空再落下（模型沒有算），表格標「偏高」，同樣膠量時排在後面。模型有算針嘴把膠壓扁、往兩側推開；沒有算膠沾在針上被帶走、牽絲，也沒有算膠堆自重攤平（所以疊高偏高、上調的量偏保守）。</li>
  <li><b>判定名詞解釋（v3.1.1）</b>：自動最佳化視窗最下方列出「判定」欄會出現的每一種結果（達標、邊緣達標、碰針、設備限制、超過週期、膠層沒到位、窗口不足、覆蓋差、溢膠超、溫升超、壓合超、需重新搜尋、未全部達標、待複核、未完成），用白話說明它的意思和該怎麼辦；前面先解釋膠量窗口、公差、複核、粗細網格四個詞。可以收合，搜尋中也看得到。</li>
  <li><b>說明在「?」裡</b>：介面上的小圓圈問號，游標移過去（手機點一下）就會顯示該項的說明；表格裡的判定、膠條、覆蓋等格子也可以移過去看細節。</li>
  <li><b>夾氣顏色</b>：壓合畫面下方工具列可切換夾氣顏色（洋紅、藍、黃、黑），遇到和膠材相近的顏色時換一個；選擇會記在這台電腦。</li>
  <li><b>最佳化精細度</b>：快速／標準／精細／極精細四級，越精細候選越多、找窗口與複核的組數越多、網格越細；選級時會依這台電腦試算一次估出時間。搜尋分散在多個執行緒並行；搜尋中可按「停止搜尋」，會保留已完成的部分結果（標示「未複核」者不能當最終建議）。只有在細網格、公差內多個點都達標的結果才算「達標」（最差溢膠離上限的距離在計算誤差之內的標「邊緣達標」）；前幾名與每種圖樣最好的一組會複核；套用時網格會設成該結果使用的網格。</li>
  <li><b>情境</b>：覺得不錯的參數按結果卡的「存成情境」（未壓合會自動先算），再改參數繼續試；「情境比較」依目標（覆蓋、溢膠、膠層壓到墊片，與有填的溫升、壓合時間上限）判定，達標者膠量少的在前，可載入、改名、刪除、匯出 CSV／JSON。情境存在這台電腦的瀏覽器；瀏覽器存不下時會明講，請改用匯出 JSON 備份。</li>
  <li><b>疊高</b>：路徑重複經過的地方（例如米字形每條來回、中心反覆經過、轉角）膠會疊起來。模擬依出膠順序一格一格把膠鋪上去：後面那趟落在先前的膠上；針嘴離下面的膠變近時，新出的膠會被針嘴壓扁、變寬；高出針嘴的膠會被針嘴推到兩側。3D 畫面、結果卡的「膠高 / 寬」與壓合都用這同一份膠形。疊到針嘴高度時警告「針嘴碰到前一道膠」（針頭沾膠、拖絲沒有算），自動最佳化也會當作埋針扣分。</li>
  <li><b>針嘴與膠條</b>：同樣每 mm 膠量下，膠條的高與寬由針嘴離面高度決定；針嘴內徑決定出膠量與膠條品質。結果卡的拉細倍率（針嘴內孔截面 ÷ 膠條截面）0.7–1.5 視為良好，偏大代表膠條被拉細，偏小代表堆疊；匹配內徑 ≈ √(4 × 每 mm 膠量 / π)。間隙很薄、膠又很黏時，細針嘴出膠慢、粗針嘴膠條被拉細，需要在膠條與週期之間取捨。</li>
  <li><b>曲線</b>：退離完成後的灰色區域是「尾膠結算」——模型繼續積分關膠後逐漸衰減的出膠，讓體積帳目完整，並非機台等待時間；週期時間以「動作完成」計。</li>
</ol>
<p class="muted">視角：全機／工作區／機頭／供膠站／近看／跟隨；①–④ 等角方向；360° 自由旋轉；正交與透視可切換。所有零件以 mm 真實比例繪製；設備外形依公開尺寸，細部與管路為示意。</p>
<p class="muted">本工具所有結果為工程假設、未經實機校準，用於縮小試驗範圍與比較方案，不能取代透明板或首件驗證。</p>`;
$('#show-sources').onclick = () => {
  renderSources();
  $('#sources-dialog').showModal();
};
$('#help').onclick = () => $('#help-dialog').showModal();
$$('[data-close]').forEach((b) => (b.onclick = () => b.closest('dialog').close()));
$$('dialog').forEach((d) => d.addEventListener('click', (e) => e.target === d && d.close()));
