// v3.3.1: the time of a press step takes the plate speed at both of its ends, each with the film as it is then.
import test from 'node:test';
import assert from 'node:assert/strict';
import { squeezeRaster } from '../src/compression.js';
import { discPress } from '../src/calibration.js';

const cell = 0.5;
/** A raster of `size` mm with the glue of `height(x, y)` mm in every cell (4 × 4 points each). */
const raster = (size, height) => {
  const cols = Math.round(size / cell);
  const volume = new Float64Array(cols * cols);
  for (let i = 0; i < volume.length; i++)
    for (let k = 0; k < 16; k++) volume[i] += (height(((i % cols) + ((k % 4) + 0.5) / 4) * cell - size / 2, (Math.floor(i / cols) + (Math.floor(k / 4) + 0.5) / 4) * cell - size / 2) * cell * cell) / 16;
  return { cols, rows: cols, cellSize: cell, volume };
};
const base = { airMode: 'vent', pressSpeed: 100, yieldStress: 0, settleTime: 0, holdTime: 0, frames: 0 };

test('a dot spreading under the glass plate reaches each thickness when the closed form says', () => {
  const r = raster(50, (x, y) => (Math.hypot(x, y) < 6 ? 2 : 0));
  const volumeMm3 = r.volume.reduce((a, b) => a + b, 0);
  for (const [K, n] of [[3000, 1], [3000, 0.5], [7000, 0.37]]) {
    const { frames, press } = squeezeRaster(r, { ...base, gap: 0.3, force: 50, viscosity: K, flowIndex: n, frames: 30 });
    const closed = (thickness) => {
      let [a, b] = [1e-6, 1e9];
      for (let k = 0; k < 200; k++) {
        const t = Math.sqrt(a * b);
        if (discPress({ K, n, volumeMm3, forceN: 50, time: t, startMm: 2 }).thicknessMm > thickness) a = t;
        else b = t;
      }
      return a;
    };
    for (const f of frames.filter((q) => q.phase !== 'relax' && q.gap < 0.8)) {
      const share = f.t / closed(f.gap);
      assert.ok(Math.abs(share - 1) < 0.04, `n = ${n}, ${f.gap.toFixed(3)} mm: ${f.t} s, ${share.toFixed(3)} of the closed form`);
    }
    assert.ok(frames.every((f, k) => !k || f.t >= frames[k - 1].t), 'the clock of the animation never runs back');
    assert.ok(Math.abs(press.time - frames.at(-1).t) < 1e-9);
  }
});

test('a hold time is never outlasted, also when the plate is close to a stop', () => {
  const r = raster(30, (x, y) => (Math.hypot(x, y) < 6 ? 2 : 0));
  const run = (holdTime, yieldStress) => squeezeRaster(r, { ...base, gap: 0.1, force: 30, viscosity: 3000, flowIndex: 0.4, yieldStress, holdTime });
  for (const yieldStress of [0, 300, 900])
    for (const holdTime of [0.5, 5, 60, 2000]) {
      const { press, gap } = run(holdTime, yieldStress);
      assert.ok(press.time <= holdTime * 1.02 + 1e-9, `${yieldStress} Pa, ${holdTime} s: ${press.time}`);
      if (press.stalled === 'time') assert.ok(press.time > holdTime * 0.98 && gap > 0.1);
    }
  // Rings whose sealed air holds the plate back: the smallest steps used to run past the hold (3.30 and 33.8 s).
  for (const [R, holdTime] of [[7, 3], [9, 30]]) {
    const ring = raster(36, (x, y) => (Math.hypot(x, y) < R && Math.hypot(x, y) > R - 1.5 ? 1 : 0));
    const { press } = squeezeRaster(ring, { ...base, airMode: 'compressible', pressSpeed: 1, gap: 0.2, force: 30, viscosity: 7000, flowIndex: 0.37, yieldStress: 200, holdTime });
    assert.ok(press.stalled === 'time' && press.time <= holdTime * 1.02 + 1e-9, `ring ${R} mm, ${holdTime} s: ${press.time}`);
  }
  // A longer hold never ends with a thicker film.
  for (const yieldStress of [0, 900]) {
    const gaps = [0.5, 5, 60, 2000].map((t) => run(t, yieldStress).gap);
    for (let k = 1; k < gaps.length; k++) assert.ok(gaps[k] <= gaps[k - 1] + 1e-9, gaps.join());
  }
});

test('first touch: cells that count as filled but take a little more carry no load, and the press goes on', () => {
  // A plateau a hair below the plate's first position, and one higher cell at its edge that sets that position.
  const top = 1;
  const first = top * Math.exp(-0.07);
  const r = raster(20, (x, y) => (Math.abs(x) < 5 && Math.abs(y) < 5 ? first * 0.9995 : 0));
  r.volume[(r.cols / 2) * r.cols + r.cols / 2 + 9] = top * cell * cell;
  for (const pressSpeed of [1, 0]) {
    const { press, gap } = squeezeRaster(r, { ...base, pressSpeed, gap: 0.4, force: 98, viscosity: 700, flowIndex: 0.37 });
    assert.ok(Number.isFinite(press.time) && press.time > 0 && Math.abs(gap - 0.4) < 1e-9, `${press.time}`);
  }
});
