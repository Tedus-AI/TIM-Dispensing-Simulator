// v3.3.2: a ring of glue seals a large body of air that holds the plate up until it breaks out.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ATM, KGF, squeezeRaster, estimateCompression } from '../src/compression.js';
import { fromRegistry } from '../src/engine.js';
import { tuneDose } from '../src/tuning.js';

/** A ring a < r < b (mm) of glue h thick on a square raster. */
const ringRaster = (a, b, h, cell, size = 2 * b + 20) => {
  const cols = Math.round(size / cell);
  const volume = new Float64Array(cols * cols);
  for (let i = 0; i < volume.length; i++)
    for (let q = 0; q < 64; q++) {
      const r = Math.hypot(((i % cols) + ((q % 8) + 0.5) / 8) * cell - size / 2, (Math.floor(i / cols) + (Math.floor(q / 8) + 0.5) / 8) * cell - size / 2);
      if (r > a && r < b) volume[i] += (h * cell * cell) / 64;
    }
  return { cols, rows: cols, cellSize: cell, volume };
};

/**
 * The same ring as an ordinary differential equation (SI, Newtonian, no yield stress), valid while the ring is whole:
 * the film pressure follows from r·q = V·r²/2 + C, with the gas pressure at a and 0 at b; the plate speed V and C from
 * that and from the load, the gas pressure from pV = const.
 */
function ringOde({ a, b, h, force, mu, vmax, gap }) {
  const gas = ATM * Math.PI * a * a * h;
  const at = (hh, aa, bb) => {
    const pg = gas / (Math.PI * aa * aa * hh) - ATM;
    const k = (12 * mu) / hh ** 3;
    const m11 = (k * (bb * bb - aa * aa)) / 4;
    const m12 = k * Math.log(bb / aa);
    const m21 = (k * Math.PI * (bb ** 4 - aa ** 4)) / 8;
    const m22 = (k * Math.PI * (bb * bb - aa * aa)) / 2;
    const det = m11 * m22 - m12 * m21;
    let V = (pg * m22 - m12 * force) / det;
    let C = (m11 * force - m21 * pg) / det;
    if (V > vmax) [V, C] = [vmax, (pg - m11 * vmax) / m12];
    return { V, pg, da: ((V * aa) / 2 + C / aa) / hh, db: ((V * bb) / 2 + C / bb) / hh };
  };
  const out = [];
  let t = 0;
  while (h > gap) {
    const s = at(h, a, b);
    const dt = (2e-4 * h) / s.V;
    const m = at(h - (s.V * dt) / 2, a + (s.da * dt) / 2, b + (s.db * dt) / 2);
    [h, a, b, t] = [h - m.V * dt, a + m.da * dt, b + m.db * dt, t + dt];
    out.push({ h, t, pg: at(h, a, b).pg });
  }
  return out;
}

test('a ring with sealed air: plate position and air pressure follow the semi-analytical solution until it breaks', () => {
  for (const [a, b, force, cell, down] of [[10, 14, 98, 0.5, 0.44], [8, 14, 60, 0.5, 0.45], [6, 9, 98, 0.35, 0.34]]) {
    const { frames } = squeezeRaster(ringRaster(a, b, 1, cell), { gap: 1 / 3, airMode: 'compressible', force, viscosity: 3000, flowIndex: 1, yieldStress: 0, pressSpeed: 1, settleTime: 0, holdTime: 0, frames: 24 });
    const exact = ringOde({ a: a / 1000, b: b / 1000, h: 1e-3, force, mu: 3000, vmax: 1e-3, gap: 1e-3 / 3 });
    const seen = frames.filter((f) => f.gap < 0.75 && f.gap > down);
    assert.ok(seen.length >= 8);
    for (const f of seen) {
      const e = exact.find((q) => q.h * 1000 <= f.gap);
      // v3.3.1: time −28 % to +10 %, pressure up to 28 % too high.
      assert.ok(Math.abs(f.t / e.t - 1) < 0.05, `ring ${a}–${b}, ${f.gap.toFixed(3)} mm: ${f.t.toPrecision(3)} s, exact ${e.t.toPrecision(3)} s`);
      assert.ok(Math.abs(f.bubbleKPa * 1000 - e.pg) < 0.05 * (ATM + e.pg), `ring ${a}–${b}, ${f.gap.toFixed(3)} mm: ${f.bubbleKPa.toFixed(0)} kPa, exact ${(e.pg / 1000).toFixed(0)}`);
    }
  }
});

test('air that the yield stress keeps in can stop the plate for good, in finite time', () => {
  const run = (kgf, yieldStress, holdTime = 0) => squeezeRaster(ringRaster(10, 13, 1, 0.7), { gap: 0.2, airMode: 'compressible', force: kgf * KGF, viscosity: 7000, flowIndex: 0.37, yieldStress, pressSpeed: 1, settleTime: 60, holdTime, frames: 0 });
  const stuck = run(0.15, 300);
  assert.equal(stuck.press.stalled, 'yield');
  assert.ok(stuck.gap > 0.2 && stuck.press.time < 1e9, `${stuck.gap} mm, ${stuck.press.time} s`); // 10^211 s while developing this
  assert.ok(run(10, 300).press.stalled === null, 'enough force gets there');
  assert.ok(run(0.15, 300, 5).press.time <= 5 * 1.02 + 1e-9);
});

const registry = JSON.parse(readFileSync(new URL('../../data/engineering_defaults_v0.3.json', import.meta.url)));
const press = (pattern, plate, dose, cellSize = 0.6) => {
  const settings = { shape: 'rectangle', width: 30, depth: 30, offsetX: 0, offsetY: 0, pattern, spacing: 5, edgeInset: 2, spiralShape: 'auto', spiralDirection: 'outside-in' };
  const run = tuneDose({ ...fromRegistry(registry, 'putty'), speed: 14, diameter: 2.16, mode: 'pattern', pathSettings: settings }, 0.45 * dose, 'drive').run;
  return estimateCompression(run, { shape: 'rectangle', width: 30, depth: 30, offsetX: 0, offsetY: 0, gap: 0.5, cellSize, power: 40, airMode: 'compressible', plate, pressKgf: 10, pressSpeed: 1, settleTime: 300, holdTime: 0, frames: 0 });
};

test('a picture frame: small changes of dose and grid leave coverage and overflow alone', () => {
  for (const [plate, overflow] of [['glass', 5], ['part', 2.2]]) {
    const all = [press('perimeter', plate, 1.19), press('perimeter', plate, 1.21), press('perimeter', plate, 1.2, 0.75)].map((r) => r.summary);
    const cover = all.map((s) => s.coveredPercent);
    assert.ok(Math.max(...cover) - Math.min(...cover) < 5, `${plate}: ${cover.map((v) => v.toFixed(1))} %`);
    for (const s of all) assert.ok(s.squeezeOutMm < overflow, `${plate}: ${s.squeezeOutMm} mm`); // v3.3.1: 9–21 mm under glass
  }
});

test('the result says when sealed air held the plate up, and only then', () => {
  const says = (r) => r.issues.some((w) => w.includes('撐住') && w.includes('數量級'));
  const frame = press('perimeter', 'part', 1.2);
  assert.ok(frame.summary.press.airHeld && frame.summary.press.airShare > 0.4 && frame.summary.press.airTime > 1 && says(frame));
  for (const pattern of ['serpentine', 'star']) {
    const r = press(pattern, 'part', 1.2, 0.75);
    assert.ok(!r.summary.press.airHeld && !says(r), `${pattern}: ${r.summary.press.airShare}`);
  }
});
