// v3.3: a plate the size of the component beside the glass test plate, the glue it squeezes out as a fillet, the
// overflow read along the whole edge (95 % of it, and the farthest point), the assembly gap's tolerance in the dose
// search, tolerances by dispenser and the lowest rise as an objective.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { fromRegistry, simulate } from '../src/engine.js';
import { estimateCompression, PRESS_DEFAULTS, NEW_PLATE, KGF } from '../src/compression.js';
import { createCompressionScene } from '../src/compression-scene.js';
import { sourceEdge, nearestEdge, filletReach, filletHeight, filletAlong, contourAlong, distanceOut, overflowOf, plateOf, WITHIN } from '../src/overflow.js';
import { toleranceCases, doseToleranceOf, defaultGapTolerance } from '../src/tolerance.js';
import { optimizeSettings, rejudge, resultOrder, screeningDoses, gapSpan, evaluateTask } from '../src/optimize.js';

const registry = JSON.parse(readFileSync(new URL('../../data/engineering_defaults_v0.3.json', import.meta.url)));
const near = (a, b, share, what = '') => assert.ok(Math.abs(a - b) <= Math.abs(b) * share, `${what} ${a} vs ${b}`);
const dotOf = (material, ml, extra = {}) => {
  const c = { ...fromRegistry(registry, material, 'P300'), mode: 'point', standoff: 20, gateDuration: 1, ...extra };
  const one = simulate(c).summary.deposited;
  const run = simulate({ ...c, gateDuration: 1 + ml / one });
  // A dot of exactly `ml`, whatever the start and the end of the flow add.
  return { ...run, summary: { ...run.summary, deposits: Array.from(run.summary.deposits, (v) => (v * ml) / run.summary.deposited), deposited: ml } };
};

test('outline of the heat source: lengths, normals and corner rays; the nearest point of a side', () => {
  const box = sourceEdge({ shape: 'rectangle', width: 30, depth: 20, offsetX: 4, offsetY: -3 });
  near(box.points.reduce((s, p) => s + p.ds, 0), 100, 1e-12, 'perimeter');
  near(box.points.reduce((s, p) => s + p.turn, 0), 2 * Math.PI, 1e-12, 'corners turn once around');
  for (const p of box.points) {
    assert.ok(Math.abs(Math.hypot(p.nx, p.ny) - 1) < 1e-12);
    assert.ok(distanceOut(box, p.x, p.y) < 1e-9 && Math.abs(distanceOut(box, p.x + 2 * p.nx, p.y + 2 * p.ny) - 2) < 1e-9, 'the normal points straight out');
  }
  for (const [x, y] of [[4, -14], [21, 0], [-13, 9], [0, 40], [30, -30]]) {
    const p = box.points[nearestEdge(box, x, y)];
    const best = Math.min(...box.points.filter((q) => q.ds > 0).map((q) => Math.hypot(q.x - x, q.y - y)));
    assert.ok(p.ds > 0 && Math.hypot(p.x - x, p.y - y) <= best + 0.3, `${x},${y}`);
  }
  const round = sourceEdge({ shape: 'circle', width: 20, depth: 3, offsetX: 1, offsetY: 2 });
  near(round.points.reduce((s, p) => s + p.ds, 0), 20 * Math.PI, 1e-12);
  assert.ok(Math.abs(distanceOut(round, 1 + 13, 2) - 3) < 1e-12);
});

test('fillet: its quarter circle, or flat quarter ellipse, holds the glue that left the edge', () => {
  const gap = 0.5;
  for (const area of [0.02, 0.1, 0.19, 0.2, 0.5, 3]) {
    const r = filletReach(area, gap);
    near((Math.PI / 4) * r * filletHeight(r, gap), area, 1e-12, `${area} mm²`);
    assert.ok(filletHeight(r, gap) >= gap, 'never lower than the film it comes out of');
  }
  assert.equal(filletReach(0, gap), 0);
  assert.equal(filletHeight(0, gap), 0);
  // Glue leaving one side alone, evened out over about 2 mm along the edge, keeps its volume.
  const edge = sourceEdge({ shape: 'rectangle', width: 30, depth: 30 });
  const volumes = new Float64Array(edge.points.length);
  edge.points.forEach((p, k) => p.ds > 0 && p.ny < 0 && Math.abs(p.x) < 5 && (volumes[k] = p.ds * 2)); // 2 mm² over 10 mm
  const reach = filletAlong(edge, volumes, gap, 0.5);
  near(edge.points.reduce((s, p, k) => s + p.ds * (Math.PI / 4) * reach[k] * filletHeight(reach[k], gap), 0), volumes.reduce((a, b) => a + b, 0), 1e-5, 'volume');
  const mid = edge.points.findIndex((p) => p.ny < 0 && Math.abs(p.x) < 0.2);
  near(reach[mid], filletReach(2, gap), 1e-6, 'full height in the middle');
});

test('a film under glass: its edge is interpolated between cells and does not depend on where the grid lies', () => {
  const edge = sourceEdge({ shape: 'circle', width: 20, depth: 20 });
  const film = (cell, shift, radius) => {
    const n = Math.ceil(40 / cell);
    const grid = { originX: -20 + shift, originY: -20 - shift, cellSize: cell, cols: n, rows: n };
    const fill = new Float64Array(n * n);
    // Share of each cell inside the disc, from 8 × 8 points.
    for (let i = 0; i < n * n; i++)
      for (let k = 0; k < 64; k++)
        if (Math.hypot(grid.originX + ((i % n) + ((k % 8) + 0.5) / 8) * cell, grid.originY + (Math.floor(i / n) + (Math.floor(k / 8) + 0.5) / 8) * cell) <= radius) fill[i] += 1 / 64;
    return overflowOf(edge, contourAlong(edge, grid, fill));
  };
  for (const [cell, shift] of [[1, 0], [1, 0.37], [0.5, 0], [0.5, 0.21]])
    for (const radius of [11.2, 12.35]) {
      const o = film(cell, shift, radius);
      assert.ok(Math.abs(o.within - (radius - 10)) < 0.12 * cell && Math.abs(o.farthest - (radius - 10)) < 0.2 * cell, `${cell} ${shift} ${radius}: ${o.within} ${o.farthest}`);
    }
});

test('95 % of the edge: a narrow tongue moves the farthest point, not the value the goals use', () => {
  const edge = sourceEdge({ shape: 'rectangle', width: 30, depth: 30 });
  const even = Float32Array.from(edge.points, () => 1);
  const a = overflowOf(edge, even);
  assert.ok(Math.abs(a.within - 1) < 1e-6 && Math.abs(a.farthest - 1) < 1e-6);
  const tongue = even.slice();
  edge.points.forEach((p, k) => p.ny < 0 && p.ds > 0 && Math.abs(p.x) < 2 && (tongue[k] = 5)); // 4 of 120 mm
  const b = overflowOf(edge, tongue);
  assert.ok(Math.abs(b.within - 1) < 1e-6 && Math.abs(b.farthest - 5) < 1e-6, JSON.stringify(b));
  const wide = even.slice();
  edge.points.forEach((p, k) => p.ny < 0 && p.ds > 0 && (wide[k] = 5)); // a whole side
  assert.ok(Math.abs(overflowOf(edge, wide).within - 5) < 1e-6, 'a quarter of the edge counts');
  assert.deepEqual(overflowOf(edge, even.map(() => 0)), { within: 0, farthest: 0 });
  assert.equal(WITHIN, 0.95);
});

// Squeeze film under a disc of fixed radius R that stays full (Stefan; power law: Scott 1931):
// F = 2πK/(n+3) · ((2n+1)/n)^n · R^(n+3) · v^n / h^(2n+1), v = −dh/dt, from −dp/dr = 2K/h · ((2n+1)/n · v·r/h²)^n.
const scottTime = (K, n, R, F, h0, h1) => {
  const c = ((2 * Math.PI * K) / (n + 3)) * ((2 * n + 1) / n) ** n * R ** (n + 3); // F = c · v^n / h^(2n+1)
  const p = (2 * n + 1) / n;
  return ((c / F) ** (1 / n) * (h1 ** (1 - p) - h0 ** (1 - p))) / (p - 1);
};

test('component plate against the closed form of a full disc: once it is full, the plate falls as Stefan and Scott say, plus the known bias of the steps', () => {
  // Newtonian check of the formula itself: t = 3πμR⁴/(4F) · (1/h1² − 1/h0²).
  near(scottTime(1000, 1, 0.006, 98, 1e-3, 5e-4), ((3 * Math.PI * 1000 * 0.006 ** 4) / (4 * 98)) * (1 / 5e-4 ** 2 - 1 / 1e-3 ** 2), 1e-12);
  const D = 14;
  const gap = 0.4;
  const required = ((Math.PI * D * D) / 4) * gap * 1e-3;
  const run = dotOf('putty', 3.2 * required);
  for (const [K, n] of [[4000, 1], [7000, 0.4]]) {
    const heat = { shape: 'circle', width: D, depth: D, offsetX: 0, offsetY: 0, gap, cellSize: 0.35, power: 10, ...PRESS_DEFAULTS, airMode: 'vent', plate: 'part', viscosity: K, flowIndex: n, yieldStress: 0, pressSpeed: 100, pressKgf: 2, frames: 40 };
    const r = estimateCompression(run, heat);
    // From where the film is well past full (0.7 of the thickness it fills the disc at) to the spacer.
    const frames = r.grid.frames.filter((f) => f.phase !== 'relax' && f.gap < 0.7 * 3.2 * gap);
    const [a, b] = [frames[0], frames.at(-1)];
    assert.ok(a.gap > 1.5 * gap && Math.abs(b.gap - gap) < 1e-9, `${a.gap} → ${b.gap}`);
    // Every step takes the speed at its end, where the film is thinnest, so the press time is long by up to
    // (e^d − 1)·p / (1 − e^(−p·d)) with p = (n + 1)/n and steps of d ≤ 0.07: 11 % for n = 1, 17 % for n = 0.4.
    const p = (n + 1) / n;
    const known = (Math.expm1(0.07) * p) / (1 - Math.exp(-0.07 * p));
    near(b.t - a.t, known * scottTime(K, n, D / 2000, 2 * KGF, a.gap / 1000, gap / 1000), 0.05, `n = ${n}`);
    // All that does not fit under the disc is the fillet around it, the same everywhere.
    const area = ((2.2 * required) / (Math.PI * D)) * 1000;
    near(r.summary.squeezeOutMm, filletReach(area, gap), 0.05, 'reach');
    near(r.summary.squeezeOutMaxMm, r.summary.squeezeOutMm, 0.05, 'round');
    assert.ok(r.summary.coveredPercent > 99.9);
  }
});

const pattern = (material, name, extra = {}) =>
  simulate({ ...fromRegistry(registry, material), mode: 'pattern', speed: 40, standoff: 4, ...extra, pathSettings: { shape: 'rectangle', width: 24, depth: 24, offsetX: 0, offsetY: 0, pattern: name, spacing: 4, edgeInset: 3, spiralShape: 'auto', spiralDirection: 'outside-in' } });
const source = { shape: 'rectangle', width: 24, depth: 24, offsetX: 0, offsetY: 0, gap: 0.5, cellSize: 0.6, power: 25, ...PRESS_DEFAULTS };

test('component or glass plate: the same glue, conserved; the smaller plate is down sooner and its overflow is nearer', () => {
  const run = pattern('putty', 'serpentine');
  const part = estimateCompression(run, { ...source, plate: 'part', frames: 6 });
  const glass = estimateCompression(run, { ...source, plate: 'glass', frames: 6 });
  for (const r of [part, glass]) {
    assert.ok(Math.abs(r.summary.conservationErrorMl) < 1e-9);
    near(r.summary.insideMl + r.summary.outsideMl, r.summary.depositedMl, 1e-9);
    assert.ok(r.summary.squeezeOutMm > 0 && r.summary.squeezeOutMaxMm >= r.summary.squeezeOutMm);
    assert.equal(r.edge.points.length, r.edge.reach.length);
  }
  assert.deepEqual([part.summary.plate, glass.summary.plate], ['part', 'glass']);
  assert.ok(part.summary.press.pressTime < 0.8 * glass.summary.press.pressTime, `${part.summary.press.pressTime} vs ${glass.summary.press.pressTime} s`);
  assert.ok(part.summary.squeezeOutMm < 0.8 * glass.summary.squeezeOutMm);
  assert.ok(Math.abs(part.summary.coveredPercent - glass.summary.coveredPercent) < 4);
  // Nothing is pressed outside the component.
  const { cols, cellSize, originX, originY, coverage } = part.grid;
  for (let i = 0; i < coverage.length; i++) {
    const out = distanceOut({ shape: 'rectangle', width: 24, depth: 24, offsetX: 0, offsetY: 0 }, originX + ((i % cols) + 0.5) * cellSize, originY + (Math.floor(i / cols) + 0.5) * cellSize);
    if (out > cellSize) assert.equal(coverage[i], 0);
  }
  // The fillet holds what is outside (within the smoothing at the corners), and it is a height to look at.
  const held = part.edge.points.reduce((s, p, k) => s + p.ds * (Math.PI / 4) * part.edge.reach[k] * part.edge.height[k], 0) / 1000;
  near(held, part.summary.outsideMl, 0.06, 'fillet volume');
  near(part.summary.filletHeightMm, Math.max(...part.edge.height), 1e-6);
  assert.equal(glass.summary.filletHeightMm, null);
  assert.ok(part.summary.filletHeightMm > 1 && part.issues.some((w) => w.includes('膠條最高')), 'a fillet higher than 1 mm asks for a look at the component');
  assert.ok(part.warnings[0].includes('壓板就是元件本身') && glass.warnings[0].includes('透明平板'));
  // It only grows while the plate comes down.
  const last = part.grid.frames.filter((f) => f.outside).map((f) => f.outside.reach.reduce((a, b) => a + b, 0));
  for (let k = 1; k < last.length; k++) assert.ok(last[k] >= last[k - 1] - 1e-3);
  assert.ok(glass.grid.frames.every((f) => !f.outside));
});

test('which plate: new settings use the component, a record without the field the glass plate, anything else is refused', () => {
  assert.equal(NEW_PLATE, 'part');
  assert.ok(!('plate' in PRESS_DEFAULTS));
  assert.deepEqual([plateOf({}), plateOf(null), plateOf({ plate: 'part' }), plateOf({ plate: 'x' })], ['glass', 'glass', 'part', 'glass']);
  const run = pattern('putty', 'line');
  const heat = { ...source, cellSize: 1.2 };
  assert.deepEqual(estimateCompression(run, heat).summary, estimateCompression(run, { ...heat, plate: 'glass' }).summary);
  assert.throws(() => estimateCompression(run, { ...heat, plate: 'wood' }), /加壓板/);
});

test('3D view: the component plate has its own size and the fillet stands beside it as far and high as computed', () => {
  const run = pattern('putty', 'star');
  for (const shape of ['rectangle', 'circle']) {
    const settings = { ...source, shape, offsetX: 1, offsetY: 0, plate: 'part', cellSize: 1 };
    const result = estimateCompression(run, { ...settings, frames: 5 });
    const scene = createCompressionScene({ surfaceZ: 5, material: 'putty' }, settings, result);
    scene.group.updateMatrixWorld(true);
    const size = new THREE.Box3().setFromObject(scene.plate).getSize(new THREE.Vector3());
    assert.ok(Math.abs(size.x - 24) < 0.05 && Math.abs(size.y - 24) < 0.05, `${shape} ${size.x} × ${size.y}`);
    const box = new THREE.Box3().setFromObject(scene.fillet);
    const right = Math.max(...result.edge.points.map((p, k) => p.x + p.nx * result.edge.reach[k]));
    assert.ok(scene.fillet.visible && Math.abs(box.max.x - right) < 0.05 && Math.abs(box.min.z - 5) < 1e-4, `${box.max.x} vs ${right}`);
    assert.ok(Math.abs(box.max.z - 5 - result.summary.filletHeightMm) < 0.02);
    assert.ok(!Array.from(scene.fillet.geometry.getAttribute('position').array).some(Number.isNaN));
    scene.dispose();
    const glass = createCompressionScene({ surfaceZ: 5, material: 'putty' }, { ...settings, plate: 'glass' }, estimateCompression(run, { ...settings, plate: 'glass', frames: 2 }));
    assert.ok(!glass.fillet.visible && new THREE.Box3().setFromObject(glass.plate).getSize(new THREE.Vector3()).x > 24);
    glass.dispose();
  }
});

test('tolerances: automatic by dispenser and gap, and in the screening doses', () => {
  assert.deepEqual([doseToleranceOf('R75'), doseToleranceOf('P300')], [0.1, 0.03]);
  assert.deepEqual(toleranceCases(0.5, { architecture: 'P300' }).map((c) => [c.dose, +c.gap.toFixed(3)]), [[1, 0.5], [0.97, 0.55], [1.03, 0.45]]);
  assert.deepEqual(toleranceCases(0.5, { dose: 0, gap: 0, architecture: 'P300' }).map((c) => [c.dose, c.gap]), [[1, 0.5], [1, 0.5], [1, 0.5]]);
  const [a, b] = screeningDoses({ coverage: 95 }, 0.1, [0.8, 2.5]);
  const [c, d] = screeningDoses({ coverage: 95 }, 0.1, [0.8, 2.5], 2, gapSpan(0.5, 0.05));
  assert.equal(a, c);
  near(d / b, 0.55 / 0.45, 1e-9, 'a widest gap filled and a narrowest one not overflowing lie further apart');
});

test('search with a gap tolerance: least dose at the widest gap, most at the narrowest, and both ends checked', async () => {
  const heat = { shape: 'rectangle', width: 16, depth: 16, offsetX: 0, offsetY: 0, gap: 0.5, cellSize: 1, power: 20, ...PRESS_DEFAULTS, airMode: 'vent', plate: 'part' };
  const config = { ...fromRegistry(registry, 'grease'), mode: 'pattern', speed: 10, pathSettings: { ...heat, pattern: 'n', spacing: 5, edgeInset: 2, spiralShape: 'auto', spiralDirection: 'outside-in' } };
  const options = { goals: { coverage: 85, overflow: 3, rise: null, pressTime: null }, nozzle: 'fixed', vars: { spacing: { search: false }, inset: { search: false }, speed: { search: false } }, searchCell: 1, keep: 1, verify: 1, bisections: 3 };
  const cache = new Map();
  const evaluate = async (task) => {
    const key = JSON.stringify([task.heat, task.target, task.standoff, task.config.standoff]);
    if (!cache.has(key)) cache.set(key, evaluateTask(task));
    return cache.get(key);
  };
  const plain = await optimizeSettings(config, heat, { ...options, gapTolerance: 0, evaluate });
  const both = await optimizeSettings(config, heat, { ...options, evaluate });
  assert.ok(plain.tolerance === 0.1 && both.tolerance === 0.1 && plain.gapTolerance === 0 && both.gapTolerance === defaultGapTolerance(0.5) && both.plate === 'part');
  const [p, q] = [plain.best, both.best];
  assert.ok(p.pass && q.pass, JSON.stringify([p.worst, q.worst]));
  // Coverage follows the fill of the gap: the edge moves with the widest gap.
  near(q.fCov / p.fCov, 0.55 / 0.5, 0.06, 'least dose');
  assert.ok(q.fOvf < p.fOvf && q.depositedMl > p.depositedMl);
  assert.deepEqual(q.bandPoints.map((x) => [+x.shift.toFixed(3), +x.gapMm.toFixed(3), x.bondLineMm.toFixed(3)]), [[-0.1, 0.55, '0.550'], [0, 0.5, '0.500'], [0.1, 0.45, '0.450']]);
  assert.ok(q.worst.coveredPercent === q.bandPoints[0].coveredPercent && q.worst.squeezeOutMm === q.bandPoints[2].squeezeOutMm);
  assert.ok(q.worst.stalled === null && Math.abs(q.worst.bondLineMm - 0.55) < 1e-9);
  // The result found without the gap's tolerance would not survive it: its dose is too small for the widest gap.
  const lean = await evaluate({ config: { ...config, ...p.settings }, heat: { ...heat, cellSize: both.verifyCell, frames: 0, gap: 0.55 }, target: p.factor * 0.9 * both.required, knob: 'drive', standoff: 'raise' });
  assert.ok(lean.coveredPercent < q.worst.coveredPercent);
  // Afterwards: a wider tolerance was not computed, a narrower one was.
  const wide = rejudge(both, { gapTolerance: 0.1 });
  assert.ok(wide.changed.gapTolerance && !wide.changed.tolerance && !wide.best.pass && wide.best.recheck);
  assert.ok(rejudge(both, { gapTolerance: 0.02 }).best.pass && rejudge(both).changed === null);
  await assert.rejects(optimizeSettings(config, heat, { ...options, gapTolerance: 0.5 }), /間隙公差/);
  // The lowest rise: more glue where it still helps, never a warmer joint than the least material gives.
  const cool = await optimizeSettings(config, heat, { ...options, objective: 'rise', evaluate });
  assert.ok(cool.objective === 'rise' && cool.best.pass && cool.best.depositedMl >= q.depositedMl - 1e-9 && cool.best.rise <= q.rise * 1.001, `${cool.best.rise} vs ${q.rise}`);
  assert.ok(rejudge(both, { objective: 'rise' }).changed.objective);
});

test('order by the lowest rise: 1 % bands of the highest rise in the tolerance, then the material', () => {
  const pass = (id, ml, rise) => ({ id, depositedMl: ml, rise: rise - 0.1, worst: { rise }, bead: { speedRatio: 1, drags: false }, cycle: 10, headroom: true, robust: true, reached: true, cycleOk: true, verified: true });
  const list = [pass('lean', 0.5, 2.2), pass('cool', 0.7, 2.0), pass('cooler', 0.9, 1.995), pass('hot', 0.45, 2.6)];
  const order = (objective) => [...list].sort(resultOrder(list, { objective })).map((c) => c.id);
  assert.deepEqual(order('rise'), ['cool', 'cooler', 'lean', 'hot'], '0.25 % cooler is no reason to lay 30 % more');
  assert.deepEqual(order('material'), ['hot', 'lean', 'cool', 'cooler']);
});
