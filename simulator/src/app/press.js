// The squeeze of the current settings: computed in the background after every change, and shown on the 3D stage.
import { ICONS } from '../ui/template.js';
import { pressTimeText } from '../ui/verdicts.js';
import { $, $$, beginBusy, busyProgress, endBusy, fmt, toast } from './dom.js';
import { renderResults, showPressProgress } from './results.js';
import { cameraLabels, renderState, scene, syncVoidColor } from './stage.js';
import { S } from './state.js';
import { canCompute, CANCELLED, follow, slimRun } from './worker.js';

const FRAMES = 24;
const DEBOUNCE = 400; // ms: typing or clicking through settings starts one squeeze, not one per step
// A squeeze of up to this many grid cells takes a few seconds; a larger one is first estimated on a coarser grid.
const DIRECT_CELLS = 4900;
const ROUGH_CELLS = 1800;
/** The coarser grid for a first estimate of a large heat source, mm; null when the set grid is quick enough. */
export function roughCell(heat) {
  const area = heat.width * (heat.shape === 'circle' ? heat.width : heat.depth);
  if (area / heat.cellSize ** 2 <= DIRECT_CELLS) return null;
  return Math.max(heat.cellSize, Math.ceil(Math.sqrt(area / ROUGH_CELLS) * 10) / 10);
}

let timer = null;
let job = null; // the squeeze being computed
let waiting = []; // callers of pressReady()
const settle = (ok) => {
  const list = waiting;
  waiting = [];
  list.forEach((done) => done(ok));
};
/** The settings changed: keep the last result on show as an old one and compute the new one. */
export function schedulePress({ rebuilt = false } = {}) {
  if (S.press) S.press.stale = true;
  if (S.tolCheck) S.tolCheck.stale = true;
  job?.cancel();
  job = null;
  clearTimeout(timer);
  S.pressJob = { state: canCompute() ? 'waiting' : 'idle', progress: 0, error: '' };
  if (canCompute()) timer = setTimeout(startPress, DEBOUNCE);
  if (S.stage === 'press') {
    refreshStage();
    if (rebuilt) scene.fit('heat', { animate: false }); // the scene was built anew, for perhaps another heat source
  }
}
/** Compute the squeeze now (also the retry after a failure). */
export async function startPress() {
  clearTimeout(timer);
  job?.cancel();
  const run = S.run;
  const heat = { ...S.heat };
  const slim = slimRun(run);
  const rough = roughCell(heat);
  let mine = null;
  S.pressJob = { state: 'running', progress: 0, error: '' };
  showPressProgress();
  const step = async (settings, from, to) => {
    mine = job = follow('compress', { run: slim, heat: settings, frames: FRAMES }, (p) => {
      if (job !== mine) return;
      S.pressJob.progress = from + (to - from) * p;
      showPressProgress();
    });
    const result = await mine.promise;
    return job === mine ? result : null; // replaced while it was finishing
  };
  try {
    if (rough) {
      const first = await step({ ...heat, cellSize: rough }, 0, 0.1);
      if (!first) return;
      take(first, heat, true);
    }
    const result = await step(heat, rough ? 0.1 : 0, 1);
    if (!result) return;
    job = null;
    S.pressJob = { state: 'done', progress: 1, error: '' };
    take(result, heat, false);
    settle(true);
  } catch (e) {
    if (job !== mine) return;
    job = null;
    S.pressJob = { state: 'failed', progress: 0, error: e.message };
    renderResults();
    if (S.stage === 'press') refreshStage();
    settle(false);
  }
}
function take(result, settings, coarse) {
  S.press = { result, settings, stale: false, coarse };
  renderResults();
  if (S.stage === 'press') refreshStage();
}
/** Whether there is a finished squeeze of the settings on the page. */
export const pressFresh = () => Boolean(S.press && !S.press.stale && !S.press.coarse);
/** Wait for the squeeze of the current settings, with a busy note on the stage; false when there will be none. */
export async function pressReady(text) {
  if (pressFresh()) return true;
  if (S.busy) return false;
  if (S.pressJob.state !== 'running') startPress();
  let cancelled = false;
  beginBusy(text, {
    cancel: () => {
      cancelled = true;
      settle(false);
    },
  });
  const watch = setInterval(() => busyProgress(S.pressJob.progress), 200);
  const ok = await new Promise((resolve) => waiting.push(resolve));
  clearInterval(watch);
  endBusy();
  if (cancelled) toast(CANCELLED);
  else if (!ok) toast(`壓合估算失敗：${S.pressJob.error}`, 'error');
  return ok;
}

// ───────── on the stage ─────────
let machineView = 'whole'; // the view to go back to from the pressed glue
/** Switch the 3D view between the dispensing machine and the pressed glue. */
export function showStage(stage) {
  if (S.stage === stage) {
    if (stage === 'press') animatePress(true);
    return;
  }
  S.stage = stage;
  $('.stage').dataset.show = stage;
  $$('[data-stage]').forEach((b) => {
    b.classList.toggle('active', b.dataset.stage === stage);
    b.setAttribute('aria-pressed', String(b.dataset.stage === stage));
  });
  if (stage === 'press') {
    S.playing = false;
    machineView = scene.mode;
    refreshStage({ animate: true });
    scene.fit('heat');
  } else {
    cancelAnimationFrame(S.pressAnim);
    S.pressAnim = null;
    $('#press-bar').hidden = true;
    scene.clearCompression();
    scene.fit(machineView);
  }
  renderState();
  cameraLabels();
}
/** Draw the pressed glue there is: perhaps the last one, while a new one is being computed. */
function refreshStage({ animate = false } = {}) {
  cancelAnimationFrame(S.pressAnim);
  S.pressAnim = null;
  $('#press-bar').hidden = false;
  const p = S.press;
  for (const id of ['#press-play', '#press-scrub']) $(id).disabled = !p || p.stale;
  if (!p) {
    $('#press-gap').textContent = S.pressJob.state === 'failed' ? '壓合沒有算完' : '壓合計算中…';
    return;
  }
  syncVoidColor();
  const view = scene.showCompression(p.result, p.settings);
  $('#press-scrub').max = String(view.frameCount - 1);
  if (animate && !p.stale) animatePress(true);
  else showPressFrame(view.frameCount - 1);
  renderState();
  cameraLabels();
}
function showPressFrame(k) {
  const view = scene.compression;
  if (!view) return;
  scene.setCompressionFrame(k);
  const f = view.frames[k];
  const s = S.press.result.summary;
  const scrub = $('#press-scrub');
  scrub.value = String(k);
  scrub.style.setProperty('--p', `${(k / Math.max(1, view.frameCount - 1)) * 100}%`);
  const seat = s.press?.pressTime ?? 0;
  const about = s.press?.airHeld ? '約 ' : '';
  const when = f.phase === 'relax' ? `靜置 +${fmt(f.t - seat, f.t - seat < 10 ? 1 : 0)} s` : `壓合 ${about}${pressTimeText(f.t ?? 0)}`;
  const parts = [when, `膠層 ${fmt(f.gap, f.gap < 0.1 ? 3 : 2)} mm`, `覆蓋 ${fmt(f.coveredPercent ?? s.coveredPercent, 1)}%`];
  if (f.bubbles) parts.push(`氣泡 ${f.bubbles}`);
  $('#press-gap').textContent = S.press.stale ? '重新計算中…' : parts.join(' · ');
}
export function animatePress(fromStart) {
  const view = scene.compression;
  if (!view) return;
  cancelAnimationFrame(S.pressAnim);
  const n = view.frameCount;
  const t0 = performance.now();
  const startK = fromStart ? 0 : Number($('#press-scrub').value);
  const span = 2400 * ((n - 1 - startK) / Math.max(1, n - 1));
  const step = (now) => {
    const k = Math.max(startK, Math.min(n - 1, startK + Math.round((Math.max(0, now - t0) / Math.max(1, span)) * (n - 1 - startK))));
    showPressFrame(k);
    S.pressAnim = k < n - 1 ? requestAnimationFrame(step) : null;
  };
  S.pressAnim = requestAnimationFrame(step);
}
$('#press-scrub').oninput = (e) => {
  cancelAnimationFrame(S.pressAnim);
  showPressFrame(Number(e.target.value));
};
$('#press-play').innerHTML = ICONS.play;
$('#press-play').onclick = () => scene.compression && animatePress(Number($('#press-scrub').value) >= scene.compression.frameCount - 1);
$$('[data-stage]').forEach((b) => b.addEventListener('click', () => showStage(b.dataset.stage)));
