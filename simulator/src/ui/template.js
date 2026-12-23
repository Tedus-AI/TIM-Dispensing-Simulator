// Static page skeleton. The modules in src/app fill the named slots.
export const PATTERN_ICONS = {
  line: '<path d="M4 12h16"/>',
  n: '<path d="M5 19V5l14 14V5"/>',
  serpentine: '<path d="M4 5h15a2 2 0 0 1 0 4H5a2 2 0 0 0 0 4h14a2 2 0 0 1 0 4H4"/>',
  spiral: '<path d="M4 4h16v16H6V7h11v10H9v-7h5v4"/>',
  star: '<path d="M4 4l16 16M20 4L4 20M12 4v16M4 12h16"/>',
  perimeter: '<rect x="4" y="4" width="16" height="16" rx="1"/>',
};
export const PATTERN_NAMES = { line: '中心線', n: 'N 形', serpentine: '蛇形', spiral: '螺旋', star: '米字形', perimeter: '外框' };

const icon = (d, size = 16) =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
export const ICONS = {
  play: icon('<path d="M7 5v14l11-7z" fill="currentColor" stroke="none"/>'),
  pause: icon('<path d="M7 5h3v14H7zM14 5h3v14h-3z" fill="currentColor" stroke="none"/>'),
  restart: icon('<path d="M4 12a8 8 0 1 0 2.3-5.6M4 4v4h4"/>'),
  step: icon('<path d="M6 5v14l9-7zM17 5v14"/>'),
  reset: icon('<path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5"/>'),
  orbit: icon('<circle cx="12" cy="12" r="3"/><path d="M12 3c5 0 9 4 9 9M12 21c-5 0-9-4-9-9"/><path d="M19 9l2 3 2-3M5 15l-2-3-2 3"/>'),
  cube: icon('<path d="M12 3 4 7.5v9L12 21l8-4.5v-9z"/><path d="M4 7.5 12 12l8-4.5M12 12v9"/>'),
  sun: icon('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>'),
  moon: icon('<path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z"/>'),
  book: icon('<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2zM4 21V5"/>'),
  help: icon('<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.7M12 17h.01"/>'),
  download: icon('<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>'),
  press: icon('<path d="M4 6h16M12 6v6M8 12h8l-2 4h-4zM4 20h16"/>'),
  compare: icon('<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>'),
  close: icon('<path d="M6 6l12 12M18 6 6 18"/>'),
  save: icon('<path d="M5 3h11l3 3v15H5z"/><path d="M8 3v6h8V3M8 21v-7h8v7"/>'),
  spark: icon('<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6"/>'),
  pin: icon('<path d="M12 21s-6-5.3-6-11a6 6 0 1 1 12 0c0 5.7-6 11-6 11z"/><circle cx="12" cy="10" r="2"/>'),
  list: icon('<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/>'),
  drop: icon('<path d="M12 3s6 6.4 6 11a6 6 0 0 1-12 0c0-4.6 6-11 6-11z"/>'),
  stop: icon('<rect x="6" y="6" width="12" height="12" rx="1.5" fill="currentColor" stroke="none"/>'),
  undo: icon('<path d="M9 7 4 12l5 5"/><path d="M4 12h10a6 6 0 0 1 0 12h-2" transform="translate(0 -5)"/>'),
  redo: icon('<path d="m15 7 5 5-5 5"/><path d="M20 12H10a6 6 0 0 0 0 12h2" transform="translate(0 -5)"/>'),
  upload: icon('<path d="M12 15V4M7 9l5-5 5 5M5 20h14"/>'),
  report: icon('<path d="M6 3h9l4 4v14H6z"/><path d="M15 3v4h4M9 12h7M9 16h7M9 8h3"/>'),
  ruler: icon('<path d="M3 17 17 3l4 4L7 21z"/><path d="m7 13 2 2M10 10l2 2M13 7l2 2"/>'),
  alert: icon('<path d="M12 4 2.5 20h19z"/><path d="M12 10v5M12 17.5h.01"/>'),
  expand: icon('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'),
  collapse: icon('<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>'),
  keyboard: icon('<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M7 10h.01M11 10h.01M15 10h.01M7 14h10"/>'),
};

const tipMark = (text) => `<span class="tip" tabindex="0" role="img" aria-label="說明" data-tip="${text}">?</span>`;
const closeButton = `<button data-close class="ghost icon-only" aria-label="關閉">${ICONS.close}</button>`;
const swatch = (color, name) => `<button data-void-color="${color}" style="--c:${color}" aria-label="夾氣顏色：${name}" data-tip="${name}"></button>`;

export function pageTemplate(version) {
  return `
<header class="topbar">
  <h1>TIM 點膠研究室</h1>
  <div class="scenario" id="scenario" aria-label="目前的膠材與架構"></div>
  <div class="top-actions">
    <span class="badge-warn" tabindex="0" data-tip="所有結果皆為工程假設、未經實機校準（23 °C 參考條件），供方案相對比較，不能作為量產配方或驗收依據；請以透明板或首件驗證。"><span class="long">工程假設 · </span>未校準</span>
    <button class="ghost icon-only" id="undo" title="復原上一個設定變更（Ctrl+Z）" aria-label="復原" disabled>${ICONS.undo}</button>
    <button class="ghost icon-only" id="redo" title="重做（Ctrl+Y）" aria-label="重做" disabled>${ICONS.redo}</button>
    <button class="ghost" id="open-optimize" title="搜尋膠量與間隙有變動時仍達標的設定（O）" aria-label="自動最佳化"><span class="ico">${ICONS.spark}</span><span>自動最佳化</span></button>
    <button class="ghost" id="show-scenarios" title="比較存下來的情境（S）" aria-label="情境比較"><span class="ico">${ICONS.list}</span><span>情境比較</span><em class="count" id="scenario-count" hidden></em></button>
    <button class="ghost" id="help" title="使用說明、快速鍵與參數來源（?）" aria-label="說明與來源"><span class="ico">${ICONS.help}</span><span>說明與來源</span></button>
    <button class="ghost icon-only" id="theme" title="切換深色／淺色" aria-label="切換深色／淺色">${ICONS.moon}</button>
  </div>
</header>
<div class="workspace">
  <aside class="panel config" aria-label="設定">
    <section class="dose" aria-label="膠量">
      <div class="dose-head"><h2>膠量${tipMark('需求＝熱源面積 × 組裝間隙。輸入想要的膠量（× 需求、mL 或 g）就會反推設定：線與圖樣先調壓力（P300 調轉速），到極限才改速度；單點先調開膠時間。')}</h2><span id="dose-req">需求 —</span></div>
      <div class="dose-row">
        <input type="number" id="dose-value" min="0.0001" max="10000" step="any" aria-label="膠量">
        <select id="dose-unit" aria-label="膠量單位"><option value="factor">× 需求</option><option value="ml">mL</option><option value="g">g</option></select>
        <span id="dose-eq"></span>
      </div>
      <button class="chip-btn" id="dose-back" hidden></button>
      <label class="check"><input type="checkbox" id="dose-auto"><span id="dose-auto-text">換圖樣時自動調壓力，維持這個膠量</span></label>
      <p id="dose-drive"></p>
      <select id="dose-knob" aria-label="改膠量時調哪一個設定"></select>
    </section>
    <nav class="tabs" role="tablist" aria-label="設定步驟">
      <button role="tab" data-tab="part" class="active">工件</button>
      <button role="tab" data-tab="equipment">膠材</button>
      <button role="tab" data-tab="path">路徑</button>
      <button role="tab" data-tab="ending">收尾</button>
      <button role="tab" data-tab="press">壓合</button>
    </nav>
    <div class="tab-body" id="tab-body"></div>
    <footer class="config-foot"><button id="defaults" class="text-button" title="把這個膠材與架構的所有設定改回預設值">恢復預設</button><span class="saved" id="saved-note">已自動保存</span></footer>
  </aside>
  <main class="center">
    <section class="stage card" aria-label="3D 畫面" data-show="machine">
      <div id="viewport" class="viewport"></div>
      <div class="stage-head">
        <div class="seg stage-switch" role="group" aria-label="看哪個階段"><button data-stage="machine" class="active" aria-pressed="true">點膠機台</button><button data-stage="press" aria-pressed="false">壓合結果</button></div>
        <div class="seg views" role="group" aria-label="機台視角">
          <button data-view="whole" class="active">全機</button><button data-view="work">工作區</button><button data-view="head">機頭</button><button data-view="feed" hidden>供膠站</button><button data-view="close">近看</button><button data-view="follow">跟隨</button>
        </div>
        <div class="cam-tools">
          <details class="menu"><summary class="tool">圖層</summary><div class="menu-panel">
            <label class="check machine-only"><input type="checkbox" id="show-planned" checked><i class="sw path"></i>規劃路徑</label>
            <label class="check machine-only"><input type="checkbox" id="show-exit" checked><i class="sw exit"></i>退離軌跡</label>
            <label class="check machine-only"><input type="checkbox" id="show-heat" checked><i class="sw heat"></i>熱源輪廓</label>
            <div class="void-colors" role="group" aria-label="夾氣顏色"><span>夾氣顏色</span>${swatch('#ff2d55', '洋紅')}${swatch('#2563eb', '藍')}${swatch('#facc15', '黃')}${swatch('#111827', '黑')}</div>
          </div></details>
          <details class="menu"><summary class="tool">視角</summary><div class="menu-panel">
            <div class="menu-row"><span>等角方向</span><div class="seg corners" role="group" aria-label="等角方向"><button data-corner="0" title="X+ / Y+">①</button><button data-corner="1" title="X− / Y+">②</button><button data-corner="2" class="active" title="X− / Y−">③</button><button data-corner="3" title="X+ / Y−">④</button></div></div>
            <button class="menu-item" id="free-orbit" aria-pressed="false">${ICONS.orbit}自由旋轉</button>
            <button class="menu-item" id="projection" aria-pressed="false">${ICONS.cube}透視</button>
            <button class="menu-item" id="reset-camera">${ICONS.reset}重設視角（Home）</button>
            <p class="note" id="stage-tip"></p>
          </div></details>
          <button class="tool icon-only" id="focus-toggle" aria-pressed="false" title="畫面最大化：收合左右與下方欄位（F）" aria-label="畫面最大化">${ICONS.expand}</button>
        </div>
      </div>
      <div class="stage-low">
        <div class="hud" id="hud"></div>
        <div class="scale" aria-hidden="true"><i id="scale-line"></i><span id="scale-label">10 mm</span></div>
      </div>
      <div class="stage-bars">
        <div class="press-bar" id="press-bar" hidden>
          <button class="tool icon-only" id="press-play" aria-label="播放壓合" title="播放壓合">${ICONS.play}</button>
          <input type="range" id="press-scrub" min="0" max="23" step="1" value="23" aria-label="壓合進程">
          <span id="press-gap" aria-live="off"></span>
          <div class="seg small" role="group" aria-label="壓合著色"><button data-press-color="material" class="active">膠色</button><button data-press-color="front">前緣時序</button></div>
        </div>
        <div class="focus-bar" id="focus-bar" role="group" aria-label="最大化時的播放控制" hidden>
          <button id="focus-play" class="primary">${ICONS.play}<span>播放點膠</span></button>
          <button id="focus-restart" class="tool icon-only" title="回到起點" aria-label="回到起點">${ICONS.restart}</button>
          <input type="range" id="focus-scrub" aria-label="點膠時間" min="0" max="1000" step="1" value="0">
          <span id="focus-time" class="mono"></span>
          <button id="focus-exit" class="tool" title="展開左右與下方欄位（F 或 Esc）">${ICONS.collapse}<span>展開面板</span></button>
        </div>
      </div>
      <div class="busy-chip" id="busy" hidden role="status" aria-live="polite">
        <span class="spinner" aria-hidden="true"></span><span id="busy-text">計算中…</span>
        <div class="progress"><i id="busy-bar"></i></div>
        <button class="stop-btn" id="busy-cancel">${ICONS.stop}<span>取消</span></button>
      </div>
    </section>
    <section class="dock card" aria-label="點膠過程">
      <div class="transport">
        <button id="play" class="primary">${ICONS.play}<span>播放點膠</span></button>
        <button id="restart" class="tool icon-only" title="回到起點" aria-label="回到起點">${ICONS.restart}</button>
        <div class="scrub-wrap"><input type="range" id="scrubber" aria-label="點膠時間" min="0" max="1000" step="1" value="0"><div class="marks" id="marks"></div></div>
        <span id="time-readout" class="mono"></span>
        <select id="playback-speed" aria-label="播放速度"><option value="0.25">0.25×</option><option value="0.5">0.5×</option><option value="1" selected>1×</option><option value="2">2×</option></select>
        <select id="chart-type" aria-label="曲線"><option value="q">出口流量</option><option value="output">累積膠量</option><option value="speed">移動速度</option><option value="z">針嘴高度</option></select>
      </div>
      <div class="chart-wrap"><svg id="chart" class="chart" role="img" aria-label="隨時間變化的曲線；點擊可跳到該時間"></svg><span id="chart-readout" class="readout mono" hidden></span></div>
    </section>
  </main>
  <aside class="panel results" aria-label="結果">
    <div class="results-scroll" id="results"></div>
  </aside>
</div>
<dialog id="material-dialog" class="dialog material"><div id="material-body"></div></dialog>
<dialog id="scenarios-dialog" class="dialog wide"><div class="dialog-head"><h2>情境比較</h2>${closeButton}</div><div id="scenarios-body"></div></dialog>
<dialog id="optimize-dialog" class="dialog wide resizable"><div class="dialog-head"><h2>自動最佳化${tipMark('在目前條件下搜尋「膠量和間隙在公差內變動仍達標」的設定，排序可選膠量最少或溫升最低。這是模擬器上的數值搜尋，結果與模型同樣未經實機校準。視窗可拖曳右下角調整大小。')}</h2>${closeButton}</div><div id="optimize-body"></div></dialog>
<dialog id="help-dialog" class="dialog"><div class="dialog-head"><h2>使用說明</h2>${closeButton}</div><div id="help-body"></div></dialog>
<dialog id="keys-dialog" class="dialog"><div class="dialog-head"><h2>鍵盤快速鍵</h2>${closeButton}</div><div id="keys-body"></div></dialog>
<dialog id="sources-dialog" class="dialog wide"><div class="dialog-head"><h2>參數來源與假設</h2>${closeButton}</div><p class="muted">標「更新」的是查證後替換或新增的值，研究原檔不變。所有項目都還沒有經過實機驗證。</p><div class="table-scroll"><table><thead><tr><th>參數</th><th>值</th><th>類型</th><th>依據與出處</th></tr></thead><tbody id="source-rows"></tbody></table></div></dialog>
<div id="toast" popover="manual" role="status"></div>
<div id="tipbox" popover="manual" role="tooltip"></div>
<span id="app-version" hidden>${version}</span>`;
}
