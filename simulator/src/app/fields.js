// Left column: the five settings tabs and what their fields do.
import { fitSqueeze } from '../calibration.js';
import { squeezeRheology } from '../compression.js';
import { airScale, calibrateFlow, flowExponent, needlePressure, PCP_MAX_PRESSURE, pcpPressureRpm, R75_AIR, REFERENCE_TEMPERATURE, SHUTOFF_COMPARISON, thermalShift } from '../engine.js';
import { MATERIALS } from '../materials.js';
import { gaugeTable, nearestNeedle, NOZZLE_PRESETS } from '../optimize.js';
import { plateOf } from '../overflow.js';
import { PATTERN_ICONS, PATTERN_NAMES } from '../ui/template.js';
import { $, $$, BAR, clean, esc, fmt, tip, toast } from './dom.js';
import { renderDose } from './dose.js';
import { renderLater } from './goals.js';
import { openMaterial } from './material.js';
import { schedulePress } from './press.js';
import { renderResults } from './results.js';
import { changePattern, pcp, persistSession, profileConfig, recomputeKeeping, remember, renderScenario, tryRecompute } from './run.js';
import { scene } from './stage.js';
import { PRESS_KEYS, S } from './state.js';

const TAGS = { tds: ['TDS', 'tag-tds'], derived: ['推導', 'tag-derived'], ai: ['AI 初估', 'tag-ai'], geo: ['幾何', 'tag-geo'], spec: ['原廠', 'tag-tds'] };
/** A field shows at most four decimals, so that it fits; the setting itself is not rounded. */
const shown = (v) => (Number.isFinite(v) && Math.abs(v) >= 0.01 ? +clean(v).toFixed(4) : clean(v));
function num({ bind, label, value, unit = '', min, max, tag, hint, disabled, step = 'any' }) {
  const [t, cls] = TAGS[tag] || [tag, 'tag-ai'];
  return `<label class="field${disabled ? ' disabled' : ''}"><span class="lbl">${label}${tag ? `<em class="tag ${cls}">${t}</em>` : ''}${tip(hint)}</span><span class="input"><input type="number" data-bind="${bind}" value="${esc(shown(value) ?? '')}" min="${min}" max="${max}" step="${step}" ${disabled ? 'disabled' : ''} aria-label="${esc(label)}"><b>${unit}</b></span></label>`;
}
function select({ bind, id, label, value, options, hint }) {
  return `<label class="field"><span class="lbl">${label}${tip(hint)}</span><select ${bind ? `data-bind="${bind}"` : ''} ${id ? `id="${id}"` : ''}>${options.map(([v, t]) => `<option value="${esc(v)}" ${String(v) === String(value) ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
}
// The gauge closest to a bore, only when the bore is within the gauge range (else empty).
export const gaugeNear = (d) => (d >= 0.2 && d <= 4.3 ? nearestNeedle(d).label : '');
// Needle size: a standard gauge (or the 1/8" guideline nozzle) from the list, or any bore typed in.
function nozzleFields(c, isPcp) {
  const preset = NOZZLE_PRESETS.find((n) => Math.abs(n.id - c.diameter) < 1e-6);
  const options = NOZZLE_PRESETS.map((n) => [String(n.id), n.label === '1/8"' ? `1/8 吋（${n.id} mm，Laird 指南用嘴）` : `${n.label}（${n.id.toFixed(2)} mm）`]);
  options.push(['custom', preset ? '自訂內徑' : `自訂（最接近 ${nearestNeedle(c.diameter).label}）`]);
  const table = `常見點膠針頭內徑（mm），號數越大越細：\n${gaugeTable()}\n1/8 吋 3.175（Laird 指南用嘴）\n14–25G 為 Nordson EFD 一般針頭型錄值，其餘為標準壁厚不鏽鋼針管；不同廠牌、薄壁針頭略有差異，請以手上針頭的型錄為準。${isPcp ? '\nP300 的出膠量不受針嘴影響，只影響持膠量、膠條與外觀。' : ''}`;
  return `${select({ id: 'sel-nozzle', label: '針頭規格', value: preset ? String(preset.id) : 'custom', options, hint: '選標準針頭會自動填入下面的內徑；也可以直接輸入任何內徑。' })}${num({ bind: 'c.diameter', label: '針嘴內徑', value: c.diameter, unit: 'mm', min: 0.2, max: 8, tag: 'geo', hint: table })}`;
}
const group = (title, body, { open = true, note } = {}) =>
  `<details class="group" ${open ? 'open' : ''}><summary><span>${title}${tip(note)}</span></summary><div class="group-body">${body}</div></details>`;
// Paste temperature: what it does to the consistency and, on a time-pressure dispenser, to the dose.
function temperatureField(c, isPcp) {
  const aT = thermalShift(c);
  const m = flowExponent(c);
  const perDegree = (Math.exp(((c.activationEnergy * 1000) / 8.314462618) / (c.temperature + 273.15) ** 2) - 1) * 100;
  const off = Math.abs(c.temperature - REFERENCE_TEMPERATURE) > 1e-9 && c.activationEnergy > 0;
  const effect = off ? `稠度 ×${fmt(aT, 2)}${isPcp ? '' : `・出膠 ×${fmt(aT ** -m, 2)}`}` : `每 ±1 °C：${isPcp ? `針頭壓力 ∓${fmt(perDegree, 1)}%` : `出膠量 ±${fmt(perDegree * m, 0)}%`}`;
  const note = `膠在針筒裡的溫度。資料表、指南曲線與實測校正都當作 23 °C 的值；溫度高，膏體變稀：K(T) = K(23 °C) × exp(Ea/R × (1/T − 1/296 K))，活化能 Ea = ${fmt(c.activationEnergy, 0)} kJ/mol（AI 初估，在「響應與材料模型」可改）。\n${
    isPcp
      ? 'P300 是容積計量，膠量不隨溫度變，只有針頭壓力與壓合會變。'
      : `氣壓式的出膠量 ∝ K^(−${fmt(m, 1)})：在目前溫度每差 1 °C，稠度約差 ${fmt(perDegree, 1)}%、膠量約差 ${fmt(perDegree * m, 0)}%。這是時間壓力式量產膠量漂移的主要來源之一，車間溫度或膠筒剛從冷藏拿出來都會影響。`
  }\n壓合用同一個溫度的膏體。熱傳導率不隨溫度變。`;
  return `<div class="temp-row">${num({ bind: 'c.temperature', label: '膠溫', value: c.temperature, unit: '°C', min: 0, max: 120, tag: 'ai', hint: note })}<div class="temp-effect ${off ? 'on' : ''}"><span>相對 23 °C</span><b>${effect}</b></div></div>`;
}
function renderEquipment() {
  const c = S.config;
  const isPcp = pcp();
  const mat = MATERIALS[c.material];
  const method = isPcp ? '理想容積計量' : c.material === 'putty' ? 'TDS 參考點 × 冪律管流' : '冪律管流（剪切變稀）';
  const methodNote = isPcp
    ? `每轉 ${c.displacement} mL × 轉速 × 效率；滿腔與起停時間為假設。`
    : c.material === 'putty'
      ? `90 psi 時 75 g/min（TDS）；壓力冪次 m=${c.pressureExponent} 取自 Laird 點膠指南曲線形狀。Q ∝ P^m · d^(3+m) / L^m。`
      : `黏度 2,500,000 cP（TDS，Brookfield 2 rpm，約 1 s⁻¹）當作稠度 K；剪切變稀指數 n=${c.flowIndex} 比照 Laird 同類膏體曲線（AI 初估）。Q ∝ P^(1/n) · d^(3+1/n) / L^(1/n)：針嘴內剪切率高、視黏度低很多。絕對出膠量不確定數倍，請用實測校正。`;
  const q = S.run ? S.run.Q : 0;
  return `
  <div class="fields">
    ${select({ id: 'sel-material', label: '膠材', value: c.material, options: [['putty', 'Laird Tputty 910'], ['grease', 'Laird Tgrease 2500']] })}
    ${select({ id: 'sel-arch', label: '出膠架構', value: c.architecture, options: [['R75', 'R75 氣壓 75cc'], ['P300', 'P300 PCP']] })}
  </div>
  <div class="material-card" style="--glue:#${mat.color.toString(16).padStart(6, '0')}">
    <i></i><div><b>${mat.name}</b><span>${mat.kind}</span><span>k ${mat.conductivity} W/m·K · 最小 BLT ${mat.minBondLine * 1000} µm · ${mat.density} g/cc · ${mat.colorName}</span></div>
  </div>
  <div class="method"><span>${method}${tip(methodNote)}</span><strong>${fmt(q, 3)} <small>mL/s 穩態</small></strong></div>
  ${temperatureField(c, isPcp)}
  ${group(
    '驅動與針嘴',
    (isPcp
      ? num({ bind: 'c.rpm', label: '計量軸轉速', value: c.rpm, unit: 'rpm', min: 0, max: 300, tag: 'ai', hint: `針頭出口壓力約 ${fmt(needlePressure(c, q), 0)} psi（PCP 上限 ${PCP_MAX_PRESSURE} psi；這支針頭約 ${fmt(Math.min(pcpPressureRpm(c), 9999), pcpPressureRpm(c) < 10 ? 1 : 0)} rpm 以下）。超過時實機漏流或停機` }) + num({ bind: 'c.efficiency', label: '容積效率', value: c.efficiency, unit: '', min: 0, max: 1, tag: 'ai' })
      : `<div class="with-btn">${num({ bind: 'c.pressure', label: '驅動表壓', value: S.pressureUnit === 'bar' ? c.pressure * BAR : c.pressure, unit: S.pressureUnit, min: 0, max: S.pressureUnit === 'bar' ? 6.89475729 : 100, tag: 'ai', hint: '控制器上限 100 psi（Performus X100 額定）' })}<button class="chip-btn" id="pressure-unit">${S.pressureUnit === 'psi' ? 'bar' : 'psi'}</button></div>`) +
      nozzleFields(c, isPcp) +
      num({ bind: 'c.nozzleLength', label: '等效直管長', value: c.nozzleLength, unit: 'mm', min: 1, max: 100, tag: 'ai', hint: isPcp ? '影響持膠量與針頭出口壓力（PCP 要把膠推過針頭，壓力不可超過 290 psi）' : '流量基準長度：請填實際針頭長度，再加約數個內徑的入口損失' }),
  )}
  ${group(
    '用實測出膠量校正',
    `<label class="field"><span class="lbl">實測重量</span><span class="input"><input type="number" id="cal-grams" min="0" step="any" placeholder="秤重結果" aria-label="實測重量"><b>g</b></span></label><label class="field"><span class="lbl">出膠時間</span><span class="input"><input type="number" id="cal-seconds" min="0" step="any" value="60" aria-label="出膠時間"><b>s</b></span></label>${
      isPcp
        ? ''
        : `<p class="note inline-note">第二組（選填）：換一個壓力再量一次，可擬合${c.material === 'putty' ? '壓力冪次 m' : '剪切變稀指數 n'}${tip('同一支針嘴、不同壓力（例如 40 與 80 psi）各量一次。流量隨壓力增加得越快，膏體越剪切變稀；這決定換針嘴、換壓力時模型外推準不準。')}</p><label class="field"><span class="lbl">第二組壓力</span><span class="input"><input type="number" id="cal-p2" min="0" step="any" placeholder="psi" aria-label="第二組壓力"><b>psi</b></span></label><label class="field"><span class="lbl">第二組重量</span><span class="input"><input type="number" id="cal-g2" min="0" step="any" placeholder="g" aria-label="第二組重量"><b>g</b></span></label><label class="field"><span class="lbl">第二組時間</span><span class="input"><input type="number" id="cal-s2" min="0" step="any" value="60" aria-label="第二組時間"><b>s</b></span></label>`
    }<button class="chip-btn" id="cal-apply">校正出膠量</button>`,
    {
      open: false,
      note: `模型的出膠量是用資料表推估的，未經實機校準。用目前的${isPcp ? '轉速' : '壓力'}與針嘴（${fmt(c.diameter, 2)} mm）在原地連續出膠（例如 60 秒，避開開關膠的頭尾）後秤重，輸入重量與時間，模型就會對齊實測：${isPcp ? '調整容積效率' : c.material === 'putty' ? '調整 90 psi 參考流率' : '調整稠度 K'}。${isPcp ? '' : '再加第二組不同壓力的量測，會一併擬合流量隨壓力變化的冪次。'}目前模型約 ${fmt(q * c.density * 60, 3)} g/min；換針嘴或膠材後建議再量一次。`,
    },
  )}
  ${group(
    '響應與材料模型',
    num({ bind: 'c.delay', label: '起膠延遲', value: c.delay, unit: 's', min: 0, max: 2, tag: 'ai' }) +
      num({ bind: 'c.tauOn', label: isPcp ? '起停時間常數' : '上升時間常數', value: c.tauOn, unit: 's', min: 0.001, max: 2, tag: 'ai' }) +
      (isPcp ? '' : num({ bind: 'c.tauOff', label: '卸壓下降時間常數', value: c.tauOff, unit: 's', min: 0.001, max: 2, tag: 'ai' })) +
      num({ bind: 'c.activationEnergy', label: '流動活化能 Ea', value: c.activationEnergy, unit: 'kJ/mol', min: 0, max: 120, tag: 'ai', hint: '膠溫對稠度的影響程度；0 = 不隨溫度變。矽系膏體約 14–20、非矽系油約 25–45（AI 初估）。可在兩個膠溫各秤一次出膠量：Ea = R·ln(Q₂/Q₁) ÷ (m·(1/T₁ − 1/T₂))，m 為流量對壓力的冪次' }) +
      (!isPcp && c.material === 'putty'
        ? num({ bind: 'c.pressureExponent', label: '壓力冪次 m', value: c.pressureExponent, unit: '', min: 0.1, max: 4, tag: 'derived', hint: '指南曲線 20–100 psi 擬合 2.73；1 = 線性' }) +
          num({ bind: 'c.referenceRate', label: '90 psi 參考流率', value: c.referenceRate, unit: 'mL/s', min: 0, max: 10, tag: 'tds', hint: '75 g/min ÷ 3.2 g/cc；指南圖讀約 75 cc/min，單位待 Laird 確認' })
        : '') +
      (!isPcp && c.material === 'grease'
        ? num({ bind: 'c.viscosity', label: '稠度 K（1 s⁻¹ 視黏度）', value: c.viscosity, unit: 'Pa·sⁿ', min: 1, max: 100000, tag: 'tds', hint: 'TDS Brookfield 2 rpm 2,500,000 cP' }) +
          num({ bind: 'c.flowIndex', label: '剪切變稀指數 n', value: c.flowIndex, unit: '', min: 0.1, max: 1.2, tag: 'ai', hint: '1 = 牛頓流體；Laird 同類膏體約 0.37–0.42' })
        : ''),
    {
      open: false,
      note: `起停常數與流動活化能為 AI 初估${isPcp ? '' : `。氣壓式：時間常數指膠筒內「氣壓」的上升與卸壓，出膠量跟著壓力的 m 次方（Q ∝ P^m，m = ${fmt(c.material === 'putty' ? c.pressureExponent : 1 / (c.flowIndex ?? 1), 2)}），所以起膠比氣壓慢（起頭少出約 H_m × τ 秒的量，m = 2.5 時 H_m ≈ 1.7）、關膠後殘壓出膠只有 τ ÷ m；指膠筒裝填 ${R75_AIR.referenceFill} mL 時；氣壓式的壓力經活塞上方的空氣建立，膠越少空氣越多、反應越慢，目前裝填 ${fmt(c.fill, 1)} mL 的實際時間常數為 ${fmt(c.tauOn * airScale(c), 3)} / ${fmt(c.tauOff * airScale(c), 3)} s`}。膠溫的影響見上方「膠溫」（指南：低於 23 °C 流率下降，60–80 °C 加熱可改善）。`,
    },
  )}
  ${group(
    '膠筒與預填管路',
    num({ bind: 'c.fill', label: '膠筒初始裝填', value: c.fill, unit: 'mL', min: c.residual, max: isPcp ? 300 : 75, tag: c.material === 'putty' ? 'tds' : 'ai', hint: c.material === 'putty' ? (isPcp ? '300cc 鋁筒裝填 300 cc（960 g）' : '75cc EFD 裝填 56 cc（179 g）') : `Tgrease 實際包材：${MATERIALS.grease.packaging}` }) +
      num({ bind: 'c.residual', label: '不可用殘量', value: c.residual, unit: 'mL', min: 0, max: c.fill, tag: 'ai' }) +
      (isPcp ? num({ bind: 'c.hoseId', label: '供料管內徑', value: c.hoseId, unit: 'mm', min: 1, max: 25, tag: 'ai' }) + num({ bind: 'c.hoseLength', label: '供料管長', value: c.hoseLength, unit: 'mm', min: 0, max: 5000, tag: 'ai' }) : ''),
    { open: false, note: isPcp ? '管路已預填，只計入持膠量；未求解壓降。畫面管路為示意。' : '氣壓式：裝填越少，活塞上方空氣越多，起停反應越慢（時間常數與空氣體積成正比），膠筒快用完時起頭與收尾膠量會變。可把裝填改小，看膠筒後段的情況。畫面氣管與控制器為示意。' },
  )}`;
}
// ① Design inputs: the heat source (component contact face), the bond-line gap set by the spacers, the
// component power, and the plate that is dispensed on.
function renderPart() {
  const h = S.heat;
  const c = S.config;
  const mat = MATERIALS[c.material];
  const imported = c.workpieceKind !== 'plate';
  return `
  <div class="fields">
  ${select({ bind: 'h.shape', label: '熱源形狀', value: h.shape, options: [['rectangle', '矩形'], ['circle', '圓形']], hint: '熱源＝元件接觸面。它和組裝間隙決定需要多少膠，也決定路徑的範圍。' })}
    ${num({ bind: 'h.width', label: h.shape === 'circle' ? '直徑' : '長 X', value: h.width, unit: 'mm', min: 1, max: 500, tag: 'ai' })}
    ${h.shape === 'circle' ? '' : num({ bind: 'h.depth', label: '寬 Y', value: h.depth, unit: 'mm', min: 1, max: 500, tag: 'ai' })}
    ${num({ bind: 'h.offsetX', label: '中心位置 X', value: h.offsetX, unit: 'mm', min: -500, max: 500 })}
    ${num({ bind: 'h.offsetY', label: '中心位置 Y', value: h.offsetY, unit: 'mm', min: -500, max: 500 })}
    ${num({ bind: 'h.gap', label: '組裝間隙', value: h.gap, unit: 'mm', min: 0.02, max: 10, tag: 'ai', hint: `墊片高度，也就是壓完的膠層厚度（BLT）。${mat.name} 最薄約 ${mat.minBondLine} mm。` })}
    ${num({ bind: 'h.power', label: '元件功耗', value: h.power, unit: 'W', min: 0, max: 10000, tag: 'ai', hint: '只用於溫升估算' })}
  </div>
  ${group(
    '工件（點膠平板）',
    `${num({ bind: 'c.width', label: '工件長 X', value: c.width, unit: 'mm', min: 1, max: 1000, tag: 'geo', disabled: imported })}${num({ bind: 'c.depth', label: '工件寬 Y', value: c.depth, unit: 'mm', min: 1, max: 1000, tag: 'geo', disabled: imported })}
    ${num({ bind: 'c.thickness', label: '厚度', value: c.thickness, unit: 'mm', min: 0.1, max: 200, tag: 'geo', disabled: imported })}${num({ bind: 'c.fixtureHeight', label: '治具支承高度', value: c.fixtureHeight, unit: 'mm', min: 0, max: 100, tag: 'ai' })}
    <label class="field"><span class="lbl">STL 單位</span><select id="import-unit"><option value="mm">mm</option><option value="cm">cm</option><option value="m">m</option><option value="inch">inch</option></select></label><label class="field"><span class="lbl">STL 向上</span><select id="import-up"><option>Z</option><option>Y</option></select></label>
    <label class="file-button">載入 STL / GLB / glTF<input id="workpiece-file" type="file" accept=".stl,.glb,.gltf"></label>
    ${imported ? `<p class="note">${esc(c.workpieceFile?.name || '')} · ${fmt(c.width, 2)} × ${fmt(c.depth, 2)} × ${fmt(c.thickness, 2)} mm</p><button class="chip-btn wide" id="clear-workpiece">恢復虛擬平板</button>` : ''}`,
    { open: imported, note: '預設 150 × 100 × 5 mm 為虛擬壓鑄鋁平板（示意 RRU 腔體一角），非客戶工件；只影響畫面與點膠面高度。GLB／glTF 依規格以 m、Y 向上換算；STL 需指定單位與上方向。點膠面取上方水平參考面，未處理孔洞、曲面與碰撞。' },
  )}`;
}
function pressFields(h) {
  const c = S.config;
  const rh = squeezeRheology(c, h);
  const grease = c.material === 'grease';
  return `${select({
    bind: 'h.plate',
    label: '加壓板',
    value: plateOf(h),
    options: [
      ['part', '實際組裝'],
      ['glass', '透明板測試'],
    ],
    hint: '實際組裝：壓板就是元件，和熱源一樣大。膠一出元件邊緣就不再受壓，堆成貼著元件側面的圓角膠條，所以壓得比較快、溢膠比較近。沒有算膠條回推的阻力，也沒有算膠碰到旁邊零件或 PCB，壓合時間是偏快的估計。\n透明板測試：壓板比膠大，膠出了熱源仍夾在兩板之間，適合和透明板實測比對。',
  })}
  ${select({ bind: 'h.airMode', label: '夾氣處理', value: h.airMode, options: [['compressible', '會壓縮、排出'], ['rigid', '封住不變形'], ['vent', '全部排出']], hint: '會壓縮、排出：氣泡被壓縮，跟著膠移動，膠牆變薄時衝出去，最接近實際。\n封住不變形：空氣一被包住就固定在那裡，看最差情況。\n全部排出：不留空氣，看覆蓋率的上限。' })}
    ${num({ bind: 'h.pressKgf', label: '壓合力', value: h.pressKgf, unit: 'kgf', min: 0.01, max: 5000, tag: 'ai', hint: '手壓或治具的力' })}
    ${num({ bind: 'h.pressSpeed', label: '下降速度上限', value: h.pressSpeed, unit: 'mm/s', min: 0.01, max: 100, tag: 'ai', hint: '剛接觸時的壓板速度' })}
    ${num({ bind: 'h.viscosity', label: '稠度 K', value: rh.viscosity, unit: 'Pa·sⁿ', min: 1, max: 1e7, tag: grease ? 'tds' : 'derived', hint: grease ? '1 s⁻¹ 視黏度，與出膠模型相同' : '由出膠冪律（參考流率與壓力冪次）推算，與出膠模型相同' })}
    ${num({ bind: 'h.flowIndex', label: '剪切變稀指數 n', value: rh.flowIndex, unit: '', min: 0.1, max: 1.2, tag: grease ? 'ai' : 'derived', hint: '與出膠模型相同；1 = 牛頓流體' })}
  ${num({ bind: 'h.yieldStress', label: '降伏應力', value: rh.yieldStress, unit: 'Pa', min: 0, max: 1e6, tag: 'ai', hint: '公開散熱膏實測約 7–30 Pa。膠層越薄、攤得越大，推動它的力越大；力不夠時壓板會停在墊片上方。' })}
    ${num({ bind: 'h.settleTime', label: '靜置觀察時間', value: h.settleTime, unit: 's', min: 0, max: 3600, tag: 'ai', hint: '壓到墊片後氣泡回脹的時間；建議與透明板拍照時間一致' })}
    ${num({ bind: 'h.holdTime', label: '保壓時間上限', value: h.holdTime ?? 0, unit: 's', min: 0, max: 86400, tag: 'ai', hint: '0 = 不限，一直壓到墊片。設定後壓板只壓這麼久，膠層停在當時的厚度（例如透明板手壓 60 s）；覆蓋、夾氣、熱阻都以那個厚度計算' })}
  ${h.viscosity != null || h.yieldStress != null || h.flowIndex != null ? '<button class="chip-btn" id="rheo-reset">恢復與出膠相同的流變</button>' : ''}`;
}
function renderPath() {
  const c = S.config;
  const p = S.pattern;
  const modes = [
    ['pattern', '依熱源'],
    ['line', '直線'],
    ['point', '單點'],
  ];
  const pattern = c.mode === 'pattern';
  let head = `<div class="seg full" role="group" aria-label="路徑模式">${modes.map(([m, t]) => `<button data-mode="${m}" class="${c.mode === m ? 'active' : ''}" aria-pressed="${c.mode === m}">${t}</button>`).join('')}</div>`;
  let main = '';
  let rest = '';
  if (pattern) {
    head += `<div class="patterns" role="group" aria-label="圖樣">${Object.keys(PATTERN_NAMES)
      .map((k) => `<button data-pattern="${k}" class="${p.pattern === k ? 'active' : ''}" aria-pressed="${p.pattern === k}"><svg viewBox="0 0 24 24" width="40" height="40" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATTERN_ICONS[k]}</svg><span>${PATTERN_NAMES[k]}</span></button>`)
      .join('')}</div>`;
    if (['serpentine', 'spiral'].includes(p.pattern)) main += num({ bind: 'p.spacing', label: '路徑間距', value: p.spacing, unit: 'mm', min: 0.2, max: 1000, tag: 'ai' });
    main += num({ bind: 'p.edgeInset', label: '邊界內縮', value: p.edgeInset, unit: 'mm', min: 0, max: 500, tag: 'ai', hint: '針尖離熱源邊緣的距離；膠會再向外擴。' });
  } else if (c.mode === 'line') {
    main += num({ bind: 'c.lineLength', label: '路徑長度', value: c.lineLength, unit: 'mm', min: 1, max: 250, tag: 'ai' });
  } else {
    main += num({ bind: 'c.gateDuration', label: '開膠時間', value: c.gateDuration, unit: 's', min: 0.001, max: 10, tag: 'ai', hint: '改上方的膠量會自動調整它' });
  }
  if (!pattern) main += num({ bind: 'c.offsetX', label: c.mode === 'line' ? '中心 X' : '點位 X', value: c.offsetX, unit: 'mm', min: -500, max: 500 }) + num({ bind: 'c.offsetY', label: c.mode === 'line' ? '中心 Y' : '點位 Y', value: c.offsetY, unit: 'mm', min: -500, max: 500 });
  if (c.mode !== 'point') {
    main += num({ bind: 'c.speed', label: '移動速度', value: c.speed, unit: 'mm/s', min: 1, max: 800, tag: 'ai' });
    rest += group(
      '加減速與轉角',
      num({ bind: 'c.acceleration', label: '加速度', value: c.acceleration, unit: 'mm/s²', min: 1, max: 10000, tag: 'ai' }) +
        num({ bind: 'c.startDwell', label: '起點出膠等待', value: c.startDwell, unit: 's', min: 0, max: 5, tag: 'ai', hint: '開膠後先停在起點再移動，避免起頭膠太細（機台的 Feed On Delay／Head Time）。常見 0.05–0.1 s。' }) +
        (pattern
          ? select({ bind: 'c.cornerMode', label: '轉角速度', value: c.cornerMode, options: [['junction', '依轉角減速'], ['off', '不減速（對照）']] }) +
            (c.cornerMode === 'junction' ? num({ bind: 'c.junctionDeviation', label: '轉角偏差', value: c.junctionDeviation, unit: 'mm', min: 0.001, max: 5, tag: 'ai', hint: 'junction deviation：越小轉角越慢，轉角積膠越多。' }) : '')
          : ''),
      { open: false },
    );
  }
  if (pattern) {
    if (p.pattern === 'spiral') rest += `<div class="fields">${select({ bind: 'p.spiralShape', label: '螺旋形狀', value: p.spiralShape, options: [['auto', '依熱源'], ['square', '方形'], ['round', '圓形']] })}${select({ bind: 'p.spiralDirection', label: '起點', value: p.spiralDirection, options: [['outside-in', '外向內'], ['inside-out', '中心向外']] })}</div>`;
    const patternNote =
      p.pattern === 'star'
        ? '從中心往四角與四邊中點各畫一條、再回到中心，整條一筆完成。膠從中心往外推、空氣往外排，四角也有膠。'
        : 'Laird／Parker 指南提醒蛇形、螺旋、外框較易夾氣；外框會封住中間一大片空氣，壓板要等空氣衝破膠圈才壓得下去。';
    rest += `<p class="note">路徑長 ${fmt(S.run?.pathLength, 1)} mm${S.run?.motion?.corners ? `，${S.run.motion.corners} 個減速轉角，最低 ${fmt(S.run.motion.slowestCorner, 1)} mm/s` : ''}${tip(patternNote)}</p>`;
  }
  const free = S.run?.summary.freeHeight;
  main += num({
    bind: 'c.standoff',
    label: '針嘴離面',
    value: c.standoff,
    unit: 'mm',
    min: 0.1,
    max: 20,
    tag: 'ai',
    hint: `低於膠的自然高度${Number.isFinite(free) ? `（目前約 ${fmt(free, 2)} mm）` : ''}時，膠被針嘴壓成此高度並變寬，膠量不變；太低會埋針、拖膠`,
  });
  return `${head}<div class="fields">${main}</div>${rest}`;
}
function renderEnding() {
  const c = S.config;
  const isPcp = pcp();
  let body = '';
  if (c.mode !== 'point')
    body += group(
      '提前關膠',
      num({ bind: 'c.shutoffDistance', label: '終點前關膠距離', value: c.shutoffDistance, unit: 'mm', min: 0, max: 250, tag: 'ai' }) +
        `<div class="seg full presets"><button data-shutoff="0" class="${c.shutoffDistance === 0 ? 'active' : ''}">不提前（預設）</button><button data-shutoff="${SHUTOFF_COMPARISON}" class="${c.shutoffDistance === SHUTOFF_COMPARISON ? 'active' : ''}">比較值 ${SHUTOFF_COMPARISON} mm</button></div>`,
      { note: '預設 0：到終點才關膠。設定後先關膠、針嘴繼續走到終點，用來抵銷關膠後的殘壓出膠；距離依當前加減速曲線換算成時間。提前過多會欠膠。' },
    );
  body += group(
    '退離動作',
    select({
      bind: 'c.endMotion',
      label: '退離方式',
      value: c.endMotion,
      options: [
        ['vertical', '垂直抬針'],
        ['diagonal', '邊升邊回退'],
        ['liftThenBack', '先抬高再回退'],
        ['legacy', '尾膠流完才抬針（對照）'],
      ],
    }) +
      (c.endMotion === 'legacy' ? '' : `<div class="with-btn">${num({ bind: 'c.endDwell', label: '終點停留', value: c.endDwell, unit: 's', min: 0, max: 5, tag: 'ai' })}<button class="chip-btn" data-dwell="0.3" title="Laird 910 指南：小點黏針時，移動前加 0.3–0.5 s 等待">指南 0.3 s</button></div>`) +
      `${num({ bind: 'c.liftSpeed', label: '抬針速度', value: c.liftSpeed, unit: 'mm/s', min: 0.1, max: 200, tag: 'ai' })}${num({ bind: 'c.liftDistance', label: '抬針高度', value: c.liftDistance, unit: 'mm', min: 0.1, max: 50, tag: 'ai' })}` +
      (['diagonal', 'liftThenBack'].includes(c.endMotion) && c.mode !== 'point'
        ? `${num({ bind: 'c.backtrackDistance', label: '回退距離', value: c.backtrackDistance, unit: 'mm', min: 0, max: 50, tag: 'ai' })}${num({ bind: 'c.backtrackSpeed', label: '回退速度', value: c.backtrackSpeed, unit: 'mm/s', min: 0.1, max: 200, tag: 'ai' })}`
        : ''),
    { note: 'Laird 910 指南建議小點黏針時「先左右移動再抬起」並停留 0.3–0.5 s；本模型只改軌跡與時序，不預測拉絲與落點。' },
  );
  body += isPcp
    ? group(
        'PCP 反轉回吸',
        `${num({ bind: 'c.reverseDuration', label: '反轉時間', value: c.reverseDuration, unit: 's', min: 0, max: 2, tag: 'ai', hint: '0 = 停用' })}${num({ bind: 'c.reverseRpm', label: '反轉轉速', value: c.reverseRpm, unit: 'rpm', min: 0, max: 300, tag: 'ai' })}<button class="chip-btn wide" id="reverse-example">套用比較值 30 rpm / 0.05 s</button>`,
        { note: '只回收未出嘴的暫存量並獨立記帳；不吸回工件上的膠，未求解負壓或斷絲。' },
      )
    : `<p class="note inline-note">R75 沒有反轉回吸${tip('氣壓式關閉後，以「卸壓下降時間常數」近似殘壓出膠；不提供螺桿反轉。')}</p>`;
  return body;
}
// ⑤ Press: transparent plate pressed with a set force onto the spacers (the gap set in ①).
function renderPressTab() {
  const h = S.heat;
  return `
  ${group('壓合條件', pressFields(h), { open: true, note: `${plateOf(h) === 'part' ? '元件' : '透明板'}以定力壓到墊片（組裝間隙 ${fmt(h.gap, 2)} mm，在「工件」分頁設定）為止，估算覆蓋、夾氣、溢膠與熱阻。膠攤得越大越難推，力不夠時壓板停在墊片上方；設了保壓時間則壓到那時為止。熱阻以實際停住的膠層計算。改了設定會自動重算。\n到墊片後膠壓消退，被壓縮的氣泡回脹到降伏應力擋住為止。實際手壓若先快後慢，壓合中的氣泡壓縮程度不同，最終回脹結果影響較小。\n模型：平行板 Hele-Shaw 擠壓；被膠包圍的空氣依所選方式處理（預設可壓縮：pV＝常數、可隨膠流移動、膠牆變薄時排出）。熱阻＝（實際膠層 ÷ k＋TDS 推算接觸熱阻）÷ 濕潤面積。皆未經透明板實測校準。` })}
  ${group(
    '用透明板實測校正壓合',
    `<label class="field"><span class="lbl">膠點重量</span><span class="input"><input type="number" id="sq-grams" min="0" step="any" placeholder="秤重" aria-label="膠點重量"><b>g</b></span></label><label class="field"><span class="lbl">壓合力</span><span class="input"><input type="number" id="sq-kgf" min="0" step="any" value="${clean(h.pressKgf)}" aria-label="壓合力"><b>kgf</b></span></label>
    <label class="field"><span class="lbl">保壓時間</span><span class="input"><input type="number" id="sq-seconds" min="0" step="any" value="60" aria-label="保壓時間"><b>s</b></span></label><label class="field"><span class="lbl">攤開直徑</span><span class="input"><input type="number" id="sq-diameter" min="0" step="any" placeholder="量測" aria-label="攤開直徑"><b>mm</b></span></label>
    ${select({ id: 'sq-mode', label: '擬合', value: 'viscosity', options: [['viscosity', '稠度 K（量的時候膠還在慢慢變大）'], ['yield', '降伏應力（已經壓到不再變大）']], hint: '稠度 K：決定膠被壓開得多快。壓一段固定時間（例如 60 s）就量。\n降伏應力：決定這個力最薄能壓到多少。壓到直徑不再變大（通常數分鐘）才量。\n建議先用較長的時間擬合降伏應力，再用較短的時間擬合稠度。' })}
    <button class="chip-btn" id="sq-apply">校正壓合流變</button>`,
    {
      open: false,
      note: `壓合用的稠度是從出膠（針嘴內剪切率 10–1000 s⁻¹）外推到壓合（約 0.001–1 s⁻¹）的，相差 3–5 個數量級，壓合時間可能差很多；降伏應力更是 AI 初估。用一顆膠點就能校正：\n1. 在透明板上點一顆膠，秤重（扣掉板重）。\n2. 蓋上另一片透明板，不放墊片，用已知的力（砝碼最準）壓一段時間。\n3. 量膠攤開成圓的直徑（兩個方向取平均）。\n輸入後會換算膠層厚度（體積 ÷ 圓面積），並用定體積圓盤壓合的解析解反推。剪切變稀指數 n 沿用目前的值（${fmt(squeezeRheology(S.config, h).flowIndex, 2)}）。`,
    },
  )}
  ${group('估算網格', num({ bind: 'h.cellSize', label: '網格解析度', value: h.cellSize, unit: 'mm', min: 0.2, max: 5, tag: 'ai', hint: '越小越細，計算時間增加；上限 90,000 格。夾氣數量對網格敏感，比較圖樣請用相同網格' }), { open: false })}
`;
}
// The paste and dispenser chips of the top bar lead to their fields.
$('#scenario').addEventListener('click', (e) => {
  const chip = e.target.closest('[data-open-tab]');
  if (!chip) return;
  S.tab = chip.dataset.openTab;
  renderTab();
  persistSession();
  $(chip.dataset.focus)?.focus();
});
export const RENDERERS = { part: renderPart, equipment: renderEquipment, path: renderPath, ending: renderEnding, press: renderPressTab };
export function renderTab() {
  const body = $('#tab-body');
  // Re-rendering the same tab keeps its scroll and which groups are open; another tab starts as designed.
  const same = body.dataset.tab === S.tab;
  const scroll = same ? body.scrollTop : 0;
  const openGroups = same ? $$('details.group', body).map((d) => d.open) : [];
  body.innerHTML = RENDERERS[S.tab]();
  body.dataset.tab = S.tab;
  $$('details.group', body).forEach((d, i) => openGroups[i] !== undefined && (d.open = openGroups[i]));
  body.scrollTop = scroll;
  $$('[data-tab]').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === S.tab);
    b.setAttribute('aria-selected', b.dataset.tab === S.tab);
  });
  renderScenario();
}
/**
 * The same after a change of the settings: the field in use is replaced only once the browser has moved on to the
 * next one, so that Tab or a click right after typing reaches it.
 */
let tabWaits = false;
export function renderTabLater() {
  if (tabWaits) return;
  tabWaits = true;
  renderLater($('#tab-body'), () => {
    tabWaits = false;
    renderTab();
  });
}
$$('[data-tab]').forEach((b) =>
  b.addEventListener('click', () => {
    S.tab = b.dataset.tab;
    $('#tab-body').scrollTop = 0;
    renderTab();
    persistSession();
  }),
);
/** Another material opens the comparison; another architecture keeps the dose. */
function switchTo(el) {
  const c = S.config;
  if (el.id === 'sel-arch') return el.value === c.architecture || recomputeKeeping(profileConfig(c.material, el.value)) || renderTabLater();
  const wanted = el.value;
  el.value = c.material; // stays on what is in use until the comparison is answered
  if (wanted !== c.material) openMaterial(wanted);
}
// Delegated input handling for every bound field.
$('#tab-body').addEventListener('change', (e) => {
  const el = e.target;
  if (el.id === 'sel-material' || el.id === 'sel-arch') return switchTo(el);
  if (el.id === 'workpiece-file') return importWorkpiece(el);
  if (el.id === 'sel-nozzle') {
    if (el.value === 'custom') return $('[data-bind="c.diameter"]')?.focus();
    return tryRecompute({ ...S.config, diameter: Number(el.value) });
  }
  const bind = el.dataset.bind;
  if (!bind) return;
  const [scope, key] = bind.split('.');
  let value = el.value;
  if (el.type === 'number') {
    if (!el.value.trim() || !el.checkValidity()) {
      toast('請輸入欄位範圍內的數值', 'error');
      return renderTabLater();
    }
    value = Number(el.value);
  }
  if (scope === 'c') {
    if (key === 'pressure' && S.pressureUnit === 'bar') value /= BAR;
    const next = { ...S.config, [key]: value };
    if (key === 'tauOn' && pcp()) next.tauOff = value;
    return tryRecompute(next);
  }
  if (scope === 'p') return changePattern({ [key]: value });
  const previous = S.heat;
  S.heat = { ...previous, [key]: value };
  if (PRESS_KEYS.includes(key)) return pressChanged();
  if (!tryRecompute(S.config)) {
    S.heat = previous;
    renderTabLater();
  }
});
/** Only the squeeze depends on what changed: the dispensing stays, the squeeze is computed again. */
function pressChanged() {
  remember();
  schedulePress();
  renderDose();
  renderResults();
  renderTabLater();
}
$('#tab-body').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.mode) return b.dataset.mode === S.config.mode || recomputeKeeping({ ...S.config, mode: b.dataset.mode });
  if (b.dataset.pattern) return b.dataset.pattern === S.pattern.pattern || changePattern({ pattern: b.dataset.pattern });
  if (b.dataset.shutoff !== undefined) return tryRecompute({ ...S.config, shutoffDistance: Number(b.dataset.shutoff) });
  if (b.dataset.dwell !== undefined) return tryRecompute({ ...S.config, endDwell: Number(b.dataset.dwell) });
  switch (b.id) {
    case 'pressure-unit':
      S.pressureUnit = S.pressureUnit === 'psi' ? 'bar' : 'psi';
      renderDose();
      return renderTab();
    case 'reverse-example':
      return tryRecompute({ ...S.config, reverseRpm: 30, reverseDuration: 0.05 });
    case 'rheo-reset':
      S.heat = { ...S.heat, viscosity: null, flowIndex: null, yieldStress: null };
      return pressChanged();
    case 'sq-apply':
      return applySqueezeCalibration();
    case 'cal-apply': {
      // Fit the flow law to a measured steady output at the current drive and nozzle.
      try {
        const p2 = Number($('#cal-p2')?.value);
        const second = p2 > 0 ? { pressure: S.pressureUnit === 'bar' ? p2 / BAR : p2, grams: Number($('#cal-g2').value), seconds: Number($('#cal-s2').value) } : null;
        const fit = calibrateFlow(S.config, Number($('#cal-grams').value), Number($('#cal-seconds').value), second);
        const label = { viscosity: '稠度 K', flowIndex: '剪切變稀指數 n', pressureExponent: '壓力冪次 m', referenceRate: '90 psi 參考流率', efficiency: '容積效率' };
        const bad = fit.fits.find((f) => !f.inRange);
        if (bad) return toast(`${label[bad.key]}算出 ${fmt(bad.value, 3)}，超出允許範圍（${bad.range.join('–')}）；請確認重量、時間與目前的壓力和針嘴`, 'error');
        const updates = Object.fromEntries(fit.fits.map((f) => [f.key, Number(f.value.toPrecision(4))]));
        const text = fit.fits.map((f) => `${label[f.key]}${/[A-Za-z]$/.test(label[f.key]) ? ' ' : ''}改為 ${updates[f.key]}`).join('、');
        const shape = second ? `流量 ∝ 壓力^${fmt(fit.exponent, 2)}；` : '';
        if (tryRecompute({ ...S.config, ...updates })) toast(`已校正：${shape}實測出膠是模型的 ${fmt(fit.ratio, 2)} 倍，${text}`, 'ok');
      } catch (err) {
        toast(err.message, 'error');
      }
      return;
    }
    case 'clear-workpiece':
      scene.clearImport();
      return tryRecompute({ ...S.config, width: 150, depth: 100, thickness: 5, workpieceKind: 'plate', workpieceFile: null });
  }
});
// Fit the squeeze rheology to a pressed-dot test (press tab): the consistency K, or the yield stress.
function applySqueezeCalibration() {
  try {
    const rh = squeezeRheology(S.config, S.heat);
    const mode = $('#sq-mode').value;
    const fit = fitSqueeze({
      mode,
      grams: Number($('#sq-grams').value),
      density: S.config.density,
      kgf: Number($('#sq-kgf').value),
      seconds: Number($('#sq-seconds').value),
      diameterMm: Number($('#sq-diameter').value),
      n: rh.flowIndex,
      tauY: rh.yieldStress,
      K: rh.viscosity,
    });
    const value = Number(fit.value.toPrecision(3));
    const [lo, hi] = fit.key === 'viscosity' ? [1, 1e7] : [0, 1e6];
    if (!(value >= lo && value <= hi)) return toast(`算出的${fit.key === 'viscosity' ? '稠度 K' : '降伏應力'} ${fmt(value, 1)} 超出允許範圍（${lo}–${hi.toExponential(0)}）；請檢查重量、力、時間與直徑`, 'error');
    const before = fit.key === 'viscosity' ? rh.viscosity : rh.yieldStress;
    S.heat = { ...S.heat, [fit.key]: value };
    pressChanged();
    const what = fit.key === 'viscosity' ? `稠度 K ${fmt(before, 0)} → ${fmt(value, 0)} Pa·sⁿ（n ${fmt(rh.flowIndex, 2)} 不變）` : `降伏應力 ${fmt(before, 0)} → ${fmt(value, 0)} Pa`;
    const caution = fit.key === 'yieldStress' && fit.yieldLimited === false ? '；依目前的稠度，這段時間內膠可能還在變薄，這個降伏應力是上限，建議壓久一點再量' : '';
    toast(`已校正壓合：膠層 ${fmt(fit.thicknessMm, 3)} mm，${what}${caution}`, caution ? '' : 'ok');
  } catch (err) {
    toast(err.message, 'error');
  }
}
async function importWorkpiece(input) {
  const file = input.files[0];
  if (!file) return;
  S.playing = false;
  try {
    const data = await scene.importFile(file, $('#import-unit').value, $('#import-up').value);
    if (tryRecompute({ ...S.config, ...data })) toast('工件已載入。請核對尺寸；點膠使用上方水平參考面。', 'ok');
  } catch (error) {
    toast(error.message, 'error');
  }
  input.value = '';
}
