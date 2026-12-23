// The verdicts a row of the optimiser table can get (v3.1.1), in the order the glossary lists them. The table
// takes its badge text and style from here and the glossary under the table explains each one in everyday
// words, so the two cannot drift apart. `plain` says what it means; `todo` says what to do about it.
import { STANDOFF_MAX } from '../optimize.js';
import { DOSE_TOLERANCE } from '../tolerance.js';
import { limited } from '../goals.js';

const digits = (v, d) => Number(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
/** A press time in the unit a person would use: seconds, then minutes from 10 min, then hours from 2 h. */
export const pressTimeParts = (s, about = false) => {
  const [value, unit] = timeParts(s);
  return about && unit ? [String(Number(Number(value.replace(/,/g, '')).toPrecision(1))), unit] : [value, unit];
};
const timeParts = (s) => (!Number.isFinite(s) ? ['—', ''] : s < 600 ? [digits(s, s < 10 ? 1 : 0), 's'] : s < 7200 ? [digits(s / 60, 0), '分'] : s < 172800 ? [digits(s / 3600, 1), '小時'] : [digits(s / 86400, 0), '天']);
export const pressTimeText = (s) => pressTimeParts(s).filter(Boolean).join(' ');
/** The press time of a result: only its order of magnitude ("約 3 s") when trapped air held the plate up. */
export const pressTimeOf = (m) => (m.airHeld && Number.isFinite(m.pressTime) ? `約 ${pressTimeParts(m.pressTime, true).join(' ')}` : pressTimeText(m.pressTime));
export const AIR_HELD_NOTE = '「約」：封住的空氣撐住壓板，壓合時間取決於空氣何時衝破，只能看數量級。';
export const thicknessText = (mm) => (!Number.isFinite(mm) ? '—' : digits(mm, mm < 0.1 ? 3 : 2));

// The verdicts that carry a number. The glossary shows them with an x in its place.
export const shortLabel = (points) => `覆蓋差 ${points}%`;
export const overLabel = (mm) => `溢膠超 ${mm} mm`;
export const hotLabel = (degrees) => `溫升超 ${degrees} °C`;
export const slowLabel = (time) => `壓合超 ${time}`;
export const SEAT_LABEL = '膠層沒到位';
export const UNKNOWN_SEAT_LABEL = '膠層未記錄';
/** The text of a row that misses a goal: one of the two, or both joined. Empty when neither is missed. */
export const missLabel = (short, over) => [short ? shortLabel(short) : '', over ? overLabel(over) : ''].filter(Boolean).join('・');
const near = (v, d = 1) => digits(v, v < 0.1 ? d + 1 : d);
/** The coverage / overflow part of a judgement (goals.js) as badge text; empty when both are met. */
export const missedAmount = (j) => missLabel(j.short > 1e-9 ? near(j.short) : '', j.over > 1e-9 ? near(j.over) : '');
/** Everything a judgement misses, for the places that list it all (results card, scenarios, tolerance, report). */
export const missedAll = (j) =>
  [j.seated ? '' : j.unknown ? UNKNOWN_SEAT_LABEL : SEAT_LABEL, missedAmount(j), j.hot > 1e-9 ? hotLabel(Number.isFinite(j.hot) ? near(j.hot, 2) : '—') : '', j.slow > 1e-9 ? slowLabel(pressTimeText(j.slow)) : ''].filter(Boolean).join('・');

/** The same as a sentence, for the verdict at the top of the results. */
export const missedSentence = (j) =>
  [
    j.short > 1e-9 ? `覆蓋率差 ${near(j.short)} 個百分點` : '',
    j.over > 1e-9 ? `溢膠超過 ${near(j.over)} mm` : '',
    j.seated ? '' : j.unknown ? '膠層厚度沒有記錄' : '膠層沒有壓到墊片',
    j.hot > 1e-9 ? `溫升超過 ${Number.isFinite(j.hot) ? near(j.hot, 2) : '—'} °C` : '',
    j.slow > 1e-9 ? `壓合時間超過 ${pressTimeText(j.slow)}` : '',
  ]
    .filter(Boolean)
    .join('，');

// Short headings for the "needs attention" texts of the engine and the squeeze. A text without one of its own
// takes its first clause.
const ISSUE_TITLES = [
  [/高於針嘴離面/, () => '針嘴埋進膠裡'],
  [/^重複經過的地方膠會疊起來/, () => '針嘴碰到前一道膠'],
  [/^末段平均截面低於/, () => '末段偏薄，可能欠膠'],
  [/^末段平均截面高於/, () => '末段偏厚，可能積膠'],
  [/^膠圍住一大片空氣/, () => '空氣撐住壓板，壓合時間只看數量級'],
  [/^元件邊緣的膠條最高約 ([\d.]+) mm/, (m) => `元件邊緣的膠條高 ${m[1]} mm`],
  [/壓不到墊片/, () => '壓不到墊片'],
  [/^目標間隙 ([\d.]+) mm 接近/, (m) => `間隙 ${m[1]} mm 接近膠的最薄極限`],
  [/資料表最小黏結層厚度為 ([\d.]+) mm/, (m) => `間隙比膠的最薄極限 ${m[1]} mm 還小`],
  [/^保壓 .* 時膠層還在/, () => '保壓時間不夠，沒有壓到墊片'],
  [/壓到墊片約需 ([^：]+)：/, (m) => `壓到墊片要 ${m[1]}`],
  [/^熱源內有 (\d+) 處.*（共 ([\d.]+) mm²）/, (m) => `熱源內夾氣 ${m[1]} 處，${m[2]} mm²`],
  [/^針嘴離面 .* 倍/, () => '針嘴離面太高'],
  [/^圓弧段受向心加速度限制/, () => '圓弧上達不到設定速度'],
  [/^反轉指令超過/, () => '反轉超過可回收量'],
  [/^提前關膠距離達到/, () => '提前關膠太長，不會開膠'],
  [/^路徑或(估算膠線|膠形)/, () => '膠可能超出工件'],
  [/^(設定的)?熱源.*超出工件/, () => '熱源超出工件範圍'],
  [/^估算有材料超出工件/, () => '有膠超出工件範圍'],
  [/^熱源相對網格過小/, () => '熱源太小，網格不夠細'],
  [/^工件超出所選設備/, () => '工件超出機台範圍'],
  [/^工件／針嘴高度超出/, () => '高度超出 Z 行程'],
  [/^可用膠量已耗盡/, () => '膠筒的膠不夠'],
  [/^PCP 要把/, () => '螺桿泵壓力超過上限'],
];
/** An issue as { title, text }: a few words to scan, and the explanation. */
export function issueParts(text) {
  for (const [pattern, title] of ISSUE_TITLES) {
    const m = text.match(pattern);
    if (m) return { title: title(m), text };
  }
  return { title: text.split(/[：；。]/)[0], text };
}

/** The goals in words, always in the same order; `names` picks single ones (goals.js: missedLow, missedHigh). */
export const GOAL_TEXT = Object.freeze({
  coverage: (g) => `覆蓋 ≥ ${g.coverage}%`,
  overflow: (g) => `溢膠 ≤ ${g.overflow} mm`,
  seat: () => '膠層壓到墊片',
  rise: (g) => `溫升 ≤ ${g.rise} °C`,
  pressTime: (g) => `壓合 ≤ ${pressTimeText(g.pressTime)}`,
});
/** What presses the glue, and what the overflow value stands for, in the same words everywhere (v3.3). */
export const PLATE_NAMES = Object.freeze({ part: '實際組裝', glass: '透明板測試' });
export const OVERFLOW_TEXT = '溢膠是「95% 的溢膠邊緣都在這個距離以內」的值，目標用它判定；最遠的一點另外列出。';
export const goalsText = (g) => ['coverage', 'overflow', 'seat', ...(limited(g.rise) ? ['rise'] : []), ...(limited(g.pressTime) ? ['pressTime'] : [])].map((k) => GOAL_TEXT[k](g)).join('、');

export const VERDICTS = Object.freeze({
  pass: {
    label: '達標',
    cls: 'ok-badge',
    plain: '這組可以用。就算點膠機實際出的膠比設定少一點或多一點、組裝間隙也大一點或小一點（都在公差內），熱源都還是蓋得夠，膠不會溢出太遠，上板也壓得到墊片（膠層就是設定的間隙）；有設溫升或壓合時間上限的話也都沒超過。這個結論已經用細網格再算過一次確認。',
    todo: '按「套用」，再用透明板實際壓一片確認。',
  },
  marginal: {
    label: '邊緣達標',
    cls: 'mid-badge',
    plain: '算過關，但很驚險。膠量偏多、間隙偏小的時候，溢膠只比上限少一點點，少到比計算本身的誤差還小，實際做出來有可能超過。',
    todo: '表裡有別的「達標」就先選那些。一定要用這組的話，請用透明板在膠量偏多的情況下確認溢膠。',
  },
  needle: {
    label: '碰針',
    cls: 'no-badge',
    plain: '針頭會沾到膠。可能是一趟的膠就堆得比針頭高，也可能是走回頭路時撞上先前疊起來的膠。針頭一沾到膠，後面就會拖膠、牽絲，所以不管它蓋得多好，這組都不採用。',
    todo: `「針嘴離面高度」選「自動上調」，讓程式自己把針抬高。已經選了還是碰針，表示抬到上限 ${STANDOFF_MAX} mm 都不夠：請換不會重複經過同一處的圖樣，或減少膠量。`,
  },
  equipment: {
    label: '設備限制',
    cls: 'no-badge',
    plain: '機器調不出需要的膠量。最常見的是膠出不夠：壓力（或轉速）已經開到最大、移動速度也放到最慢了，還是不夠。多半是針頭太細。',
    todo: '換粗一點的針頭（「針嘴」選「自動」會自己挑）、放寬移動速度的範圍，或先到「膠材」分頁用實測的出膠量校正。',
  },
  cycle: {
    label: '超過週期',
    cls: 'no-badge',
    plain: '點完一片要花的時間，超過你設定的「週期上限」。',
    todo: '提高移動速度、換粗一點的針頭，或放寬週期上限。',
  },
  seat: {
    label: SEAT_LABEL,
    cls: 'no-badge',
    plain: '壓合結束的時候，上板還沒碰到墊片，膠層比設定的間隙厚。膠層越厚，熱越難傳過去，所以就算蓋得夠、也沒溢膠，這組還是不能用。原因有兩種：保壓時間不夠長，或是膠太硬、壓合力推不動。',
    todo: '到壓合頁把保壓時間加長（填 0 就是不限）或加大壓合力。膠量越多越難壓到位，所以也可以減少膠量。',
  },
  narrow: {
    label: '窗口不足',
    cls: 'no-badge',
    plain: '照建議的膠量點是合格的，但「可以用的膠量範圍」太窄。點膠機只要多出一點或少出一點膠，或間隙有一點出入，就會變成蓋不夠、溢太多或壓不到位，量產時不穩。',
    todo: '放寬溢膠上限或降低覆蓋率目標；或把膠量、間隙的公差改成你的設備和組裝實際會有的誤差。',
  },
  short: {
    label: shortLabel('x'),
    cls: 'no-badge',
    plain: '膠蓋得不夠，離覆蓋率目標還差 x 個百分點（x 是實際數字）。複核過的列，看的是膠量偏少、間隙偏大時最差的情況。',
    todo: '增加膠量、把路徑間距縮小，或換一種圖樣。',
  },
  over: {
    label: overLabel('x'),
    cls: 'no-badge',
    plain: '膠被壓到熱源外面太遠，比溢膠上限多出 x mm（看的是 95% 的溢膠邊緣，不是最突出的那一點）。複核過的列，看的是膠量偏多、間隙偏小時最差的情況。',
    todo: '減少膠量、把邊界內縮加大，或放寬溢膠上限。',
  },
  both: {
    label: missLabel('x', 'x'),
    cls: 'no-badge',
    plain: '兩個同時出現：有的地方蓋不到，有的地方又擠出去太多。表示這種點法的膠分布不均，或是膠量一有出入就顧此失彼，光調膠量救不回來。',
    todo: '換一種圖樣或調整間距、內縮；不然就放寬其中一個目標。',
  },
  hot: {
    label: hotLabel('x'),
    cls: 'no-badge',
    plain: '膠層的溫升比你設定的「溫升上限」多出 x 度。複核過的列，看的是最差的情況。這裡只算膠層這一段的溫升，不含散熱器和環境。',
    todo: '覆蓋還沒滿的話就增加膠量；已經滿了，就要縮小組裝間隙、換導熱更好的膠，或放寬溫升上限。',
  },
  slow: {
    label: slowLabel('x'),
    cls: 'no-badge',
    plain: '上板壓到墊片所花的時間，比你設定的「壓合時間上限」多出 x。間隙越薄、膠越多，最後一段會慢很多。',
    todo: '加大壓合力、減少膠量，或放寬壓合時間上限。',
  },
  recheck: {
    label: '需重新搜尋',
    cls: 'no-badge',
    plain: '你在搜尋之後改過目標或公差。這一列照建議的膠量點是合格的，但膠量或間隙有出入時合不合格，沒有照新的條件算過，所以先不算達標。',
    todo: '按「重新搜尋」，用新的條件再找一次。',
  },
  partial: {
    label: '未全部達標',
    cls: 'no-badge',
    plain: '複核時，有的膠量點機器調不到那個量（或沒算出結果），沒辦法確認每一點都過關，所以不算達標。很少見。',
    todo: '檢查膠量範圍和設備的壓力、速度範圍，再搜尋一次。',
  },
  pending: {
    label: '待複核',
    cls: 'no-badge',
    plain: '粗略算起來可以，但還沒用細網格再確認一次，所以先不算數。通常是它排名比較後面，還沒輪到，或搜尋中途被停止。',
    todo: '讓搜尋跑完；還是「待複核」就把搜尋精細度調高，會複核更多列。',
  },
  unfinished: {
    label: '未完成',
    cls: 'no-badge',
    plain: '只做了第一輪的粗略篩選，後面「找可用的膠量範圍」和「複核」都還沒做，不能當作結論。常見於中途按了停止，或排名太後面沒輪到。',
    todo: '讓搜尋跑完，或把搜尋精細度調高。',
  },
});

// Words the explanations lean on, explained first.
export const VERDICT_TERMS = Object.freeze([
  { term: '可以用的膠量範圍（膠量窗口）', plain: '同一種點法，膠太少會蓋不滿，膠太多會溢出去。從「剛好蓋得夠」到「再多就溢太遠」之間的膠量，就是窗口。窗口越寬，越不怕點膠機忽多忽少。' },
  { term: '公差（膠量、間隙）', plain: `量產時每一次出的膠量、每一組的間隙都會有點出入（膠量預設氣壓式 ±${Math.round(DOSE_TOLERANCE.R75 * 100)}%、螺桿式 ±${Math.round(DOSE_TOLERANCE.P300 * 100)}%；間隙預設 ±10%；都可以自己改）。一組設定要在這些出入範圍內都合格，才算數。` },
  { term: '複核', plain: '把「膠少一點又遇到間隙大、剛好、膠多一點又遇到間隙小」幾種情況，各用細網格重新算一遍。全部合格才給「達標」。' },
  { term: '粗網格、細網格', plain: '計算時把膠層切成很多小方格來算。格子越小越準，也越花時間。所以先用大格子快速找出有希望的組合，再用小格子確認。' },
]);

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** The glossary shown under the optimiser table. */
export function verdictGlossaryHtml(open = true) {
  const terms = VERDICT_TERMS.map((t) => `<div class="vg-term"><dt>${esc(t.term)}</dt><dd>${esc(t.plain)}</dd></div>`).join('');
  const items = Object.entries(VERDICTS)
    .map(([id, v]) => `<div class="vg-item" data-verdict="${id}"><dt><span class="${v.cls}">${esc(v.label)}</span></dt><dd>${esc(v.plain)}<span class="vg-todo"><b>怎麼辦</b>${esc(v.todo)}</span></dd></div>`)
    .join('');
  return `<details class="verdict-glossary" id="verdict-glossary"${open ? ' open' : ''}><summary><b>判定名詞解釋</b><small>「判定」欄可能出現的結果，用白話說明</small></summary><p class="vg-lead">先認識四個詞</p><dl class="vg-terms">${terms}</dl><p class="vg-lead">判定欄會出現的結果</p><dl class="vg-list">${items}</dl><p class="vg-foot">一列只顯示一個判定：同時有好幾個問題時，先顯示「${VERDICTS.needle.label}」，其次是「${VERDICTS.equipment.label}」、「${VERDICTS.cycle.label}」、「${VERDICTS.seat.label}」，再來是覆蓋和溢膠，最後才是溫升和壓合時間。游標移到表格裡的判定上，會顯示那一列實際的數字（差多少、是哪一個膠量點）。所有結果都是模擬估算，未經實機校準。</p></details>`;
}
