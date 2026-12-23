// The squeeze on the 3D stage.
import { $, $$, beginBusy, busyProgress, endBusy, fmt, toast } from './dom.js';
import { renderResults } from './results.js';
import { cameraLabels, renderState, scene, syncVoidColor } from './stage.js';
import { S } from './state.js';
import { CANCELLED, compute, resetWorker, slimRun } from './worker.js';

export function markPressStale() {
  const check = S.tolCheck && !S.tolCheck.stale;
  if (check) S.tolCheck.stale = true;
  if (S.press && !S.press.stale) {
    S.press.stale = true;
    renderResults();
  } else if (check) renderResults();
}
export function exitPress(render = true) {
  cancelAnimationFrame(S.pressAnim);
  S.pressAnim = null;
  if (!S.press) return;
  S.press = null;
  scene.clearCompression();
  $('#press-bar').hidden = true;
  if (render) {
    renderResults();
    renderState();
    cameraLabels();
  }
}
export async function runPress() {
  if (S.busy) return;
  beginBusy('模擬壓合…', { cancel: () => resetWorker(new Error(CANCELLED)) });
  $$('#press-cta, #focus-press').forEach((b) => (b.querySelector('span').textContent = '計算中…'));
  const heat = { ...S.heat };
  const run = S.run;
  try {
    const result = await compute('compress', { run: slimRun(run), heat, frames: 24 }, (p, label) => busyProgress(p, `模擬壓合…${label ? `　${label}` : ''}`));
    // Discard a result computed for a run or heat settings that changed while it was running.
    if (run !== S.run || JSON.stringify(heat) !== JSON.stringify(S.heat)) {
      toast('計算期間設定已變更，請重新模擬壓合');
      return;
    }
    exitPress(false);
    S.playing = false;
    S.time = run.duration;
    renderState();
    S.press = { result, settings: heat, stale: false };
    syncVoidColor();
    const view = scene.showCompression(result, heat);
    scene.fit('heat');
    const scrub = $('#press-scrub');
    scrub.max = String(view.frameCount - 1);
    $('#press-bar').hidden = false;
    renderResults();
    renderState();
    cameraLabels();
    animatePress(true);
  } catch (e) {
    if (e.message === CANCELLED) toast('已取消壓合計算');
    else toast(`壓合估算失敗：${e.message}`, 'error');
  } finally {
    endBusy();
    $$('#press-cta, #focus-press').forEach((b) => b.querySelector('span') && (b.querySelector('span').textContent = '模擬壓合'));
  }
}
function showPressFrame(k) {
  const view = scene.compression;
  if (!view) return;
  scene.setCompressionFrame(k);
  const f = view.frames[k];
  $('#press-scrub').value = String(k);
  const seat = S.press.result.summary.press?.pressTime ?? 0;
  const when = f.phase === 'relax' ? `靜置 +${fmt(f.t - seat, f.t - seat < 10 ? 1 : 0)} s` : `${f.t !== undefined ? `壓合 ${fmt(f.t, 1)} s · ` : ''}間隙 ${fmt(f.gap, 3)} mm`;
  const air = f.bubbles ? ` · 氣泡 ${f.bubbles}（${fmt(f.bubbleKPa, 0)} kPa）` : '';
  $('#press-gap').textContent = `${when} · 覆蓋 ${fmt(f.coveredPercent ?? S.press.result.summary.coveredPercent, 1)}%${air}`;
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
$('#press-play').onclick = () => animatePress(Number($('#press-scrub').value) >= scene.compression.frameCount - 1);
$('#press-exit').onclick = () => exitPress();
