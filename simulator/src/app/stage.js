// Centre column: the 3D scene, its views and layers, playback, the time chart and the maximised mode.
import { frameAt } from '../engine.js';
import { DispenseScene, VIEW_LABELS } from '../scene.js';
import { CHARTS, drawChart, moveCursor } from '../ui/chart.js';
import { ICONS } from '../ui/template.js';
import { $, $$, fmt, theme } from './dom.js';
import { store } from './storage.js';
import { showStage } from './press.js';
import { renderLedger } from './results.js';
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
  scene.mode = 'whole'; // the machine is what the page opens on
  scene.setTheme(theme);
} catch (e) {
  $('#viewport').innerHTML = '<div class="webgl-error">無法啟動 3D 顯示，請使用啟用硬體加速的桌面瀏覽器。</div>';
  throw e;
}
/** Go to a moment of the dispensing run; from the pressed glue this returns to the machine. */
function seek(t) {
  showStage('machine');
  S.playing = false;
  S.time = Math.max(0, Math.min(S.run.duration, t));
  renderState();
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
    .map(([k, t, label]) => `<button class="mark ${k}" style="left:${(t / run.duration) * 100}%" data-seek="${t}" title="${label} ${fmt(t, 3)} s" aria-label="跳到${label}"></button>`)
    .join('');
}
$('#marks').addEventListener('click', (e) => {
  const b = e.target.closest('[data-seek]');
  if (b) seek(Number(b.dataset.seek) + 1e-6);
});
export function renderChart() {
  if (!S.run || !$('#chart').clientWidth) return; // hidden while the stage is maximised
  S.chart = drawChart($('#chart'), S.run, S.chartType, S.time, S.baseline?.run?.frames ? S.baseline.run : null);
}
new ResizeObserver(() => renderChart()).observe($('#chart'));
$('#chart-type').onchange = (e) => {
  S.chartType = e.target.value;
  renderChart();
};
// Hover: the value of the curve under the pointer (and what the machine was doing then).
$('#chart').addEventListener('pointermove', (e) => {
  if (!S.chart) return;
  const t = Math.max(0, Math.min(S.run.duration, S.chart.toTime(e.clientX - $('#chart').getBoundingClientRect().left)));
  const f = frameAt(S.run, t);
  const spec = CHARTS[S.chartType];
  const out = $('#chart-readout');
  out.hidden = false;
  out.textContent = `${fmt(f.t, 2)} s · ${fmt(f[spec.key], spec.digits)} ${spec.unit} · ${f.phase}`;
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
$('#chart').addEventListener('click', (e) => S.chart && seek(S.chart.toTime(e.clientX - $('#chart').getBoundingClientRect().left)));
export function renderState() {
  const run = S.run;
  const f = (S.frame = frameAt(run, S.time));
  const pressed = S.stage === 'press';
  if (!pressed) scene.update(f);
  const done = S.time >= run.duration;
  const phase = S.time === 0 ? '就緒' : done ? '點膠完成' : S.playing ? f.phase : `已暫停（${f.phase}）`;
  const hud = $('#hud');
  hud.dataset.state = done ? 'done' : f.command && S.time > 0 ? 'dispense' : 'idle';
  hud.innerHTML = `<span class="dot"></span>${phase}<span>${fmt(f.t, 2)} s</span><span>出膠 ${fmt(f.output, 3)} mL</span><span>流量 ${fmt(f.q, 3)} mL/s</span><span class="wide">針嘴 ${fmt(f.x, 1)}, ${fmt(f.y, 1)}, ${fmt(f.z, 1)} mm</span>`;
  renderLedger();
  const label = S.playing ? '暫停' : done ? '再播一次' : S.time > 0 ? '繼續播放' : '播放點膠';
  $('#play').innerHTML = `${S.playing ? ICONS.pause : ICONS.play}<span>${label}</span>`;
  $('#focus-play').innerHTML = $('#play').innerHTML;
  $('#time-readout').textContent = `${fmt(f.t, 2)} / ${fmt(run.duration, 2)} s`;
  $('#focus-time').textContent = $('#time-readout').textContent;
  for (const id of ['#scrubber', '#focus-scrub']) {
    $(id).max = $('#scrubber').max;
    $(id).value = String(Math.round(S.time * 1000));
    $(id).style.setProperty('--p', `${(S.time / run.duration) * 100}%`);
  }
  moveCursor($('#chart'), S.chart, S.time);
}
$('#play').onclick = () => {
  showStage('machine');
  if (S.time >= S.run.duration) S.time = 0;
  S.playing = !S.playing;
  S.clock = null;
  if (S.playing) setFocus(true);
  renderState();
};
// Focus mode: starting playback collapses the settings, results and timeline so the stage fills the window; a
// floating bar on the stage keeps play / pause and the timeline reachable.
export function setFocus(on) {
  $('#app').classList.toggle('focus', on);
  $('#focus-bar').hidden = !on;
  const toggle = $('#focus-toggle');
  toggle.setAttribute('aria-pressed', String(on));
  toggle.innerHTML = on ? ICONS.collapse : ICONS.expand;
  toggle.title = on ? '展開左右與下方欄位（F 或 Esc）' : '畫面最大化：收合左右與下方欄位（F）';
  toggle.setAttribute('aria-label', on ? '展開面板' : '畫面最大化');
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
$('#restart').onclick = $('#focus-restart').onclick = () => seek(0);
$('#scrubber').oninput = $('#focus-scrub').oninput = (e) => seek(Number(e.target.value) / 1000);
export const seekBy = (dt) => seek(S.time + dt);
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
/** What the 3D view shows, in words (for the report). */
export const viewLabel = () => `${S.stage === 'press' ? '壓合結果' : VIEW_LABELS[scene.mode]} · ${scene.freeOrbit ? '自由旋轉' : `等角 ${scene.isoCorner + 1}`}${scene.projection === 'persp' ? ' · 透視' : ''}`;
export function cameraLabels() {
  $$('[data-corner]').forEach((b) => b.classList.toggle('active', !scene.freeOrbit && Number(b.dataset.corner) === scene.isoCorner));
  $('#free-orbit').setAttribute('aria-pressed', String(scene.freeOrbit));
  $('#projection').setAttribute('aria-pressed', String(scene.projection === 'persp'));
  $$('[data-view]').forEach((b) => b.classList.toggle('active', b.dataset.view === scene.mode));
  const geometry =
    S.stage === 'press'
      ? '壓合後的膠形與覆蓋是未校準的估算'
      : ['whole', 'work', 'head', 'feed'].includes(scene.mode)
        ? '機台照公開外形繪製，細部、支架與管路為示意'
        : '近看會隱藏上部機構，膠形為幾何示意';
  $('#stage-tip').textContent = `${scene.freeOrbit ? '左鍵旋轉、右鍵平移' : '拖曳平移'}、滾輪縮放。零件都是 mm 真實比例；${geometry}。`;
}
$$('[data-view]').forEach((b) =>
  b.addEventListener('click', () => {
    scene.fit(b.dataset.view);
    scene.update(S.frame);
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
// The two menus on the stage: one open at a time, closed by a click elsewhere or Esc.
const menus = $$('.stage .menu');
menus.forEach((m) => m.addEventListener('toggle', () => m.open && menus.forEach((x) => x !== m && (x.open = false))));
document.addEventListener('pointerdown', (e) => menus.forEach((m) => m.open && !m.contains(e.target) && (m.open = false)), true);
/** Close an open menu; whether there was one. */
export function closeMenus() {
  const open = menus.filter((m) => m.open);
  open.forEach((m) => {
    m.open = false;
    $('summary', m).focus();
  });
  return open.length > 0;
}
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
