// Centre column: the 3D scene, its views and overlays, playback, the time chart and the maximised mode.
import { frameAt } from '../engine.js';
import { DispenseScene, VIEW_LABELS } from '../scene.js';
import { CHARTS, drawChart, moveCursor } from '../ui/chart.js';
import { ICONS } from '../ui/template.js';
import { $, $$, fmt, theme } from './dom.js';
import { store } from './storage.js';
import { exitPress, runPress } from './press.js';
import { S } from './state.js';

export let scene;
try {
  scene = new DispenseScene($('#viewport'), {
    onScale(px, angle) {
      // Pick a round length whose projected bar is 36–110 px long.
      const mm = [0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500].find((v) => (px * v) / 10 >= 36) ?? 500;
      $('#scale-line').style.width = `${Math.min(110, (px * mm) / 10)}px`;
      $('#scale-label').textContent = `X 軸 ${mm} mm`;
      $('#scale-line').style.transform = `rotate(${angle > 90 ? angle - 180 : angle < -90 ? angle + 180 : angle}deg)`;
    },
    onView: () => cameraLabels(),
  });
  scene.setTheme(theme);
} catch (e) {
  $('#viewport').innerHTML = '<div class="webgl-error">無法啟動 3D 顯示，請使用啟用硬體加速的桌面瀏覽器。</div>';
  throw e;
}
export function renderMarks() {
  const run = S.run;
  const e = run.ending;
  $('#marks').innerHTML = [
    ['off', e.commandOff, '關膠'],
    ['arrive', e.movementEnd, '到位'],
    ['lift', e.liftStart, '抬針'],
    ['exit', e.motionEnd, '退離'],
  ]
    .map(([k, t, label]) => `<button class="mark ${k}" style="left:${(t / run.duration) * 100}%" data-seek="${t}" title="${label} ${fmt(t, 3)} s"><span>${label}</span></button>`)
    .join('');
}
$('#marks').addEventListener('click', (e) => {
  const b = e.target.closest('[data-seek]');
  if (!b) return;
  exitPress();
  S.playing = false;
  S.time = Math.min(S.run.duration, Number(b.dataset.seek) + 1e-6);
  renderState();
});
export function renderChart() {
  S.chart = drawChart($('#chart'), S.run, S.chartType, S.time, S.baseline?.run && S.baseline.run.frames ? S.baseline.run : null);
  $('#chart-unit').textContent = CHARTS[S.chartType].unit;
  $('#legend-command').hidden = S.chartType !== 'q';
  $('#legend-base').hidden = !S.baseline;
}
$$('[data-chart]').forEach((b) =>
  b.addEventListener('click', () => {
    S.chartType = b.dataset.chart;
    $$('[data-chart]').forEach((x) => x.classList.toggle('active', x === b));
    renderChart();
  }),
);
// Hover: the value of the curve under the pointer (and what the machine was doing then).
$('#chart').addEventListener('pointermove', (e) => {
  const r = $('#chart').getBoundingClientRect();
  const t = Math.max(0, Math.min(S.run.duration, S.chart.toTime(((e.clientX - r.left) / r.width) * 1000)));
  const f = frameAt(S.run, t);
  const spec = CHARTS[S.chartType];
  const out = $('#chart-readout');
  out.hidden = false;
  out.textContent = `t ${fmt(f.t, 2)} s　${spec.label} ${fmt(f[spec.key], spec.digits)} ${spec.unit}　${f.phase}`;
  const line = $('#chart-hover');
  if (line) {
    const x = S.chart.x(t);
    line.setAttribute('x1', x);
    line.setAttribute('x2', x);
    line.style.display = '';
  }
});
$('#chart').addEventListener('pointerleave', () => {
  $('#chart-readout').hidden = true;
  const line = $('#chart-hover');
  if (line) line.style.display = 'none';
});
$('#chart').addEventListener('click', (e) => {
  const r = $('#chart').getBoundingClientRect();
  const t = S.chart.toTime(((e.clientX - r.left) / r.width) * 1000);
  exitPress();
  S.playing = false;
  S.time = Math.max(0, Math.min(S.run.duration, t));
  renderState();
});
export function renderState() {
  const run = S.run;
  const f = (S.frame = frameAt(run, S.time));
  if (!S.press) scene.update(f);
  $('#hud-t').textContent = fmt(f.t, 3);
  $('#hud-out').textContent = fmt(f.output, 3);
  $('#hud-q').textContent = fmt(f.q, 3);
  $('#hud-xyz').textContent = `${fmt(f.x, 1)}, ${fmt(f.y, 1)}, ${fmt(f.z, 1)}`;
  const set = (id, text) => {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  };
  set('led-t', `t = ${fmt(f.t, 3)} s`);
  set('led-xyz', `${fmt(f.x, 1)} / ${fmt(f.y, 1)} / ${fmt(f.z, 2)} mm`);
  set('led-v', `${fmt(f.speed, 1)} mm/s`);
  set('led-rem', `${fmt(f.remaining, 3)} mL`);
  set('led-dep', `${fmt(f.deposited, 5)} mL`);
  set('led-off', `${fmt(f.offSurface * 1000, 2)} µL`);
  set('led-pend', `${fmt(f.pending * 1000, 2)} / ${fmt(f.recovered * 1000, 2)} µL`);
  set('led-fixed', `${fmt(f.fixed, 3)} mL`);
  set('led-bal', `${f.balance.toExponential(1)} mL`);
  $('#phase').textContent = S.press ? '壓合後估算 · 未校準' : S.time === 0 ? '就緒' : S.time >= run.duration ? '試驗完成' : S.playing ? f.phase : `已暫停 · ${f.phase}`;
  $('.phase').dataset.state = S.press ? 'press' : f.command ? 'dispense' : S.time >= run.duration ? 'done' : 'idle';
  const label = S.playing ? '暫停' : S.time >= run.duration ? '再次播放' : S.time > 0 ? '繼續' : '開始試驗';
  $('#play').innerHTML = `${S.playing ? ICONS.pause : ICONS.play}<span>${label}</span>`;
  $('#focus-play').innerHTML = $('#play').innerHTML;
  $('#time-readout').textContent = `${fmt(f.t, 3)} / ${fmt(run.duration, 3)} s`;
  $('#focus-time').textContent = $('#time-readout').textContent;
  for (const id of ['#scrubber', '#focus-scrub']) {
    $(id).max = $('#scrubber').max;
    $(id).value = String(Math.round(S.time * 1000));
    $(id).style.setProperty('--p', `${(S.time / run.duration) * 100}%`);
  }
  moveCursor($('#chart'), S.chart, S.time);
}
$('#play').onclick = () => {
  exitPress();
  if (S.time >= S.run.duration) S.time = 0;
  S.playing = !S.playing;
  S.clock = null;
  if (S.playing) setFocus(true);
  renderState();
};
// Focus mode: starting playback collapses the config, results and timeline panels so the stage fills the
// window; a floating bar on the stage keeps play/pause, the timeline and「模擬壓合」reachable.
export function setFocus(on) {
  $('#app').classList.toggle('focus', on);
  $('#focus-bar').hidden = !on;
  $('#focus-toggle').setAttribute('aria-pressed', String(on));
  $('#focus-toggle').innerHTML = on ? ICONS.collapse : ICONS.expand;
  $('#focus-toggle').title = on ? '展開左右與下方欄位（F 或 Esc）' : '畫面最大化：收合左右與下方欄位（F）';
  // The chart is sized from its container; redraw once it is visible again.
  if (!on) requestAnimationFrame(() => renderChart());
}
export const inFocus = () => $('#app').classList.contains('focus');
// Keep the framed view clear of the floating bars at the bottom of the stage (playback bar, press bar).
function syncStageInset() {
  const vp = $('#viewport').getBoundingClientRect();
  let top = vp.bottom;
  for (const bar of $$('.stage-bars > *')) {
    if (bar.hidden || !bar.offsetHeight) continue;
    top = Math.min(top, bar.getBoundingClientRect().top);
  }
  scene?.setBottomInset(top < vp.bottom ? vp.bottom - top + 8 : 0);
}
{
  const ro = new ResizeObserver(() => syncStageInset());
  $$('.stage-bars > *').forEach((bar) => ro.observe(bar));
  ro.observe($('#viewport'));
}
$('#focus-toggle').onclick = () => setFocus(!inFocus());
$('#focus-exit').onclick = () => setFocus(false);
$('#focus-play').onclick = () => $('#play').click();
$('#focus-restart').onclick = () => $('#restart').click();
$('#focus-scrub').oninput = (e) => {
  $('#scrubber').value = e.target.value;
  $('#scrubber').dispatchEvent(new Event('input'));
};
$('#focus-press').onclick = () => runPress();
$('#restart').onclick = () => {
  exitPress();
  S.playing = false;
  S.time = 0;
  renderState();
};
$('#step').onclick = () => {
  exitPress();
  S.playing = false;
  S.time = Math.min(S.run.duration, S.time + 0.010001);
  renderState();
};
$('#scrubber').oninput = (e) => {
  exitPress();
  S.playing = false;
  S.time = Math.min(S.run.duration, +e.target.value / 1000);
  renderState();
};
export function seekBy(dt) {
  exitPress();
  S.playing = false;
  S.time = Math.max(0, Math.min(S.run.duration, S.time + dt));
  renderState();
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden && S.playing) {
    S.playing = false;
    S.clock = null;
    renderState();
  }
});
export function loop(now) {
  if (S.playing) {
    if (S.clock !== null) S.time = Math.min(S.run.duration, S.time + ((now - S.clock) / 1000) * Number($('#playback-speed').value));
    S.clock = now;
    if (S.time >= S.run.duration) S.playing = false;
    renderState();
  } else S.clock = null;
  requestAnimationFrame(loop);
}
export function cameraLabels() {
  $$('[data-corner]').forEach((b) => b.classList.toggle('active', !scene.freeOrbit && Number(b.dataset.corner) === scene.isoCorner));
  $('#free-orbit').setAttribute('aria-pressed', String(scene.freeOrbit));
  $('#projection').setAttribute('aria-pressed', String(scene.projection === 'persp'));
  $('#projection-label').textContent = scene.projection === 'persp' ? '透視' : '正交';
  $$('[data-view]').forEach((b) => b.classList.toggle('active', b.dataset.view === scene.mode));
  const controls = scene.freeOrbit ? '左鍵旋轉 · 右鍵平移 · 滾輪縮放 · Home 重設' : '拖曳平移 · 滾輪縮放 · Home 重設';
  $('#view-label').textContent = `${VIEW_LABELS[scene.mode]} · ${scene.freeOrbit ? '自由旋轉' : `等角 ${scene.isoCorner + 1}`}${scene.projection === 'persp' ? ' · 透視' : ''}`;
  const geometry = S.press
    ? '壓合後的膠形與覆蓋為未校準估算'
    : ['whole', 'work', 'head', 'feed'].includes(scene.mode)
      ? '設備依公開外形參考，局部、支架與管路為示意'
      : '近看會隱藏上部機構；膠形為幾何示意';
  const stageTip = $('#stage-tip');
  stageTip.dataset.tip = `操作：${controls}\n所有零件以 mm 真實比例繪製；${geometry}。`;
  stageTip.setAttribute('aria-label', stageTip.dataset.tip);
}
$$('[data-view]').forEach((b) =>
  b.addEventListener('click', () => {
    scene.fit(b.dataset.view);
    if (!S.press) scene.update(S.frame);
  }),
);
$$('[data-corner]').forEach((b) => b.addEventListener('click', () => scene.setCorner(Number(b.dataset.corner))));
$('#free-orbit').onclick = () => scene.setFreeOrbit(!scene.freeOrbit);
$('#projection').onclick = () => {
  scene.setProjection(scene.projection === 'ortho' ? 'persp' : 'ortho');
  cameraLabels();
};
$('#reset-camera').onclick = () => {
  scene.setFreeOrbit(false, false);
  scene.fit(scene.mode);
};
$('#show-exit').onchange = (e) => scene.setOverlayVisibility({ exitPath: e.target.checked });
$('#show-planned').onchange = (e) => scene.setOverlayVisibility({ plannedPath: e.target.checked });
$('#show-heat').onchange = (e) => scene.setOverlayVisibility({ heatSource: e.target.checked });
$('#theme').onclick = () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  store.set('tim-theme', next);
  scene.setTheme(next);
  $('#theme').innerHTML = next === 'dark' ? ICONS.sun : ICONS.moon;
};
$('#theme').innerHTML = theme === 'dark' ? ICONS.sun : ICONS.moon;
// Trapped-air colour: four choices so it can always differ from the material (Tputty is pale red, so it
// starts blue; Tgrease is grey-white, so it starts magenta) until the user picks one.
const VOID_DEFAULT = { putty: '#2563eb', grease: '#ff2d55' };
const voidColor = () => store.get('tim-void-color') || VOID_DEFAULT[S.config?.material] || '#ff2d55';
export function syncVoidColor() {
  const c = voidColor();
  scene.setVoidColor(c);
  $$('[data-void-color]').forEach((b) => b.classList.toggle('active', b.dataset.voidColor === c));
}
$$('[data-void-color]').forEach((b) =>
  b.addEventListener('click', () => {
    store.set('tim-void-color', b.dataset.voidColor);
    syncVoidColor();
  }),
);
$$('[data-press-color]').forEach((b) =>
  b.addEventListener('click', () => {
    $$('[data-press-color]').forEach((x) => x.classList.toggle('active', x === b));
    scene.setCompressionColor(b.dataset.pressColor);
  }),
);
