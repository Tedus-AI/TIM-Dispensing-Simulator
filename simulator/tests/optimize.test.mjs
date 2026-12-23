import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fromRegistry } from '../src/engine.js';
import { PRESS_DEFAULTS } from '../src/compression.js';
import { judge, rank, optimizeSettings, searchSpace } from '../src/optimize.js';

const registry = JSON.parse(readFileSync(new URL('../../data/engineering_defaults_v0.3.json', import.meta.url)));
const goals = { coverage: 90, overflow: 3 };
// `stalled: null`: the plate reached the spacer (a result that does not say so never passes, v3.2).
const row = (depositedMl, coveredPercent, squeezeOutMm) => ({ depositedMl, coveredPercent, squeezeOutMm, stalled: null });

test('ranking: passing rows by least material, then failing rows by how far they miss', () => {
  assert.equal(judge(row(0.5, 92, 2), goals).pass, true);
  assert.equal(judge(row(0.5, 89, 2), goals).pass, false);
  assert.equal(judge(row(0.5, 95, 3.5), goals).pass, false);
  const ordered = rank([row(0.6, 99, 1), row(0.4, 91, 2.9), row(0.3, 80, 1), row(0.35, 95, 3.2)], goals);
  assert.deepEqual(
    ordered.map((r) => r.depositedMl),
    [0.4, 0.6, 0.35, 0.3],
  );
  // 5 % coverage short weighs like 1 mm overflow excess.
  assert.ok(Math.abs(judge(row(0, 85, 4), goals).deficit - 2) < 1e-12);
});

test('search space: pitch only for serpentine/spiral, insets stay inside the source', () => {
  const heat = { shape: 'rectangle', width: 30, depth: 20, gap: 0.5, cellSize: 0.5 };
  const base = { mode: 'pattern', pathSettings: { pattern: 'n', spacing: 5, edgeInset: 2 } };
  const n = searchSpace(base, heat);
  assert.deepEqual(n.spacings, [5]);
  assert.equal(n.pitched, false);
  const s = searchSpace({ ...base, pathSettings: { ...base.pathSettings, pattern: 'serpentine' } }, heat);
  assert.ok(s.pitched && s.spacings.length >= 3 && s.spacings.every((v) => v >= 1.5 && v <= 20 / 2.5));
  assert.ok(s.insets.includes(2) && s.insets.every((v) => v >= 0 && v < 20 / 2 - 1));
});

test('dose can be set through drive pressure (R75) or pump speed (P300) as well as travel speed', async () => {
  const { tuneForVolume } = await import('../src/tuning.js');
  const { simulate } = await import('../src/engine.js');
  const line = { ...fromRegistry(registry, 'grease'), mode: 'line', lineLength: 60, shutoffDistance: 0 };
  const byPressure = tuneForVolume(line, 0.03, { key: 'pressure', lo: 10, hi: 100 });
  assert.ok(byPressure.reached && byPressure.key === 'pressure' && byPressure.config.speed === line.speed);
  assert.ok(Math.abs(byPressure.run.summary.deposited - 0.03) < 0.03 * 0.03);
  assert.ok(simulate({ ...line, pressure: byPressure.config.pressure * 1.2 }).summary.deposited > byPressure.run.summary.deposited);
  const pcp = { ...fromRegistry(registry, 'grease', 'P300'), mode: 'line', lineLength: 60, shutoffDistance: 0 };
  const byRpm = tuneForVolume(pcp, 0.2, { key: 'rpm', lo: 10, hi: 150 });
  assert.ok(byRpm.reached && Math.abs(byRpm.run.summary.deposited - 0.2) < 0.2 * 0.03);
  assert.equal(tuneForVolume(line, 5, { key: 'pressure', lo: 10, hi: 100 }).reached, false, 'beyond the drive range');
});

test('bead match: matched bore from the bead cross-section, speed ratio against the nozzle exit speed', async () => {
  const { simulate } = await import('../src/engine.js');
  const { beadMatch, nearestNeedle, MATCH_BAND } = await import('../src/optimize.js');
  const run = simulate({ ...fromRegistry(registry, 'grease'), mode: 'line', lineLength: 60, shutoffDistance: 0 });
  const b = beadMatch(run);
  const area = (run.summary.deposited * 1000) / run.pathLength;
  assert.ok(Math.abs(b.beadArea - area) < 1e-12 && Math.abs(b.matchedId - Math.sqrt((4 * area) / Math.PI)) < 1e-12);
  const bore = (Math.PI * run.config.diameter ** 2) / 4;
  const exit = (run.Q * 1000) / bore;
  // Stretch = bore area ÷ laid bead cross-section = average travel speed ÷ exit speed: on a line it is close to
  // set speed ÷ exit speed (acceleration at the ends lowers it; the slower pressure-driven start, v2.2, raises it).
  assert.ok(Math.abs(b.speedRatio - bore / area) < 1e-12);
  const nominal = run.config.speed / exit;
  assert.ok(b.speedRatio < nominal * 1.08 && b.speedRatio > nominal * 0.6, `${b.speedRatio} vs ${nominal}`);
  // On short spiral segments the nozzle never reaches a high set speed: the stretch stays the same.
  const spiral = (speed) => simulate({ ...fromRegistry(registry, 'putty'), mode: 'pattern', speed, pathSettings: { shape: 'rectangle', width: 30, depth: 30, offsetX: 0, offsetY: 0, pattern: 'spiral', spacing: 2.5, edgeInset: 3.5, spiralShape: 'auto', spiralDirection: 'inside-out' } });
  const [s100, s200] = [beadMatch(spiral(100)), beadMatch(spiral(200))];
  assert.ok(Math.abs(s200.speedRatio / s100.speedRatio - 1) < 0.1, `${s100.speedRatio} ${s200.speedRatio}`);
  assert.equal(b.state, b.speedRatio > MATCH_BAND[1] ? 'stretched' : b.speedRatio < MATCH_BAND[0] ? 'piled' : 'ok');
  assert.equal(nearestNeedle(2.2).label, '12G');
  assert.equal(nearestNeedle(0.55).label, '21G');
});

test('robust search: the nominal dose keeps the tolerance inside the window and the band is verified', async () => {
  const heat = { shape: 'rectangle', width: 16, depth: 16, offsetX: 0, offsetY: 0, gap: 0.5, cellSize: 1, power: 10, ...PRESS_DEFAULTS, airMode: 'vent' };
  const config = { ...fromRegistry(registry, 'grease'), mode: 'pattern', speed: 10, pathSettings: { ...heat, pattern: 'n', spacing: 5, edgeInset: 2 } };
  const goal = { coverage: 80, overflow: 6 };
  const progress = [];
  const r = await optimizeSettings(config, heat, { goals: goal, tolerance: 0.1, gapTolerance: 0, nozzle: 'fixed', vars: { speed: { search: false } }, searchCell: 1, keep: 2, verify: 1, bisections: 3, onProgress: (p) => progress.push(p) });
  assert.ok(r.evaluations > 4 && progress.length === r.evaluations + 1 && progress.at(-1) === 1 && r.complete);
  assert.ok(progress.slice(0, -1).every((p, i, a) => p < 1 && (i === 0 || p >= a[i - 1])), 'progress rises and only reaches 1 at the end');
  assert.equal(r.knob.key, 'pressure');
  assert.equal(r.candidates.length, r.space.insets.length);
  const best = r.candidates[0];
  assert.ok(best.pass, JSON.stringify({ ...best, bead: undefined }));
  assert.ok(best.verified && best.worst.coveredPercent >= goal.coverage && best.worst.squeezeOutMm <= goal.overflow);
  assert.ok(best.fCov !== null && best.factor * 0.9 >= best.fCov - 1e-9 && best.factor * 1.1 <= best.fOvf + 1e-9);
  if (best.reached && !best.fallback) assert.equal(best.settings.speed, 10, 'pressure sets the dose, travel speed stays');
  // Passing results rank by material; within 3 % the more practical process may come first.
  const { MATERIAL_TIE } = await import('../src/optimize.js');
  for (const c of r.candidates.filter((x) => x.pass)) assert.ok(c.verified && c.depositedMl >= best.depositedMl * (1 - MATERIAL_TIE) - 1e-12);
});

test('dose knob: drive first, motion only at the drive limit, or motion directly', async () => {
  const { tuneDose } = await import('../src/tuning.js');
  const line = { ...fromRegistry(registry, 'grease'), mode: 'line', lineLength: 60, shutoffDistance: 0, speed: 10, diameter: 1.54 };
  // With a 14G needle, about 0.002 mL at 10 psi and 0.57 mL at 100 psi along this line at 10 mm/s.
  const inRange = tuneDose(line, 0.2, 'drive');
  assert.ok(inRange.reached && !inRange.fallback && inRange.key === 'pressure' && inRange.config.speed === 10);
  // Too much material for 100 psi at 10 mm/s: pressure goes to its limit and the travel speed drops.
  const pushed = tuneDose(line, 0.6, 'drive');
  assert.ok(pushed.fallback && pushed.key === 'speed' && pushed.config.pressure === 100 && pushed.config.speed < 10);
  assert.ok(pushed.reached && Math.abs(pushed.run.summary.deposited - 0.6) <= 0.6 * 0.03);
  // Too little for 10 psi: pressure goes to its lower limit and the travel speed rises.
  const thin = tuneDose(line, 0.001, 'drive');
  assert.ok(thin.fallback && thin.config.pressure === 10 && thin.config.speed > 10 && thin.reached);
  const motion = tuneDose(line, 0.2, 'motion');
  assert.ok(motion.reached && motion.key === 'speed' && motion.config.pressure === line.pressure);
  const dot = { ...line, mode: 'point', gateDuration: 1 };
  const gate = tuneDose(dot, 0.05, 'motion');
  assert.ok(gate.reached && gate.key === 'gateDuration' && Math.abs(gate.run.summary.deposited - 0.05) <= 0.05 * 0.03);
});

test('a single dot or a line is optimised by dose alone', async () => {
  const heat = { shape: 'rectangle', width: 12, depth: 12, offsetX: 0, offsetY: 0, gap: 0.5, cellSize: 1, power: 10, ...PRESS_DEFAULTS, airMode: 'vent' };
  const dot = { ...fromRegistry(registry, 'grease'), mode: 'point', gateDuration: 1, offsetX: 0, offsetY: 0 };
  const sp = searchSpace(dot, heat);
  assert.equal(sp.geometry, false);
  assert.deepEqual([sp.spacings, sp.insets], [[null], [null]]);
  const goal = { coverage: 80, overflow: 8 };
  const r = await optimizeSettings(dot, heat, { goals: goal, knob: 'motion', tolerance: 0.1, searchCell: 1, verify: 1, bisections: 3 });
  assert.equal(r.candidates.length, 1);
  assert.equal(r.knob.key, 'gateDuration');
  assert.equal(r.nozzle, 'auto', 'v1.8 default: the nozzle is chosen with the process');
  const best = r.candidates[0];
  assert.ok(best.verified && best.settings.gateDuration > 0);
  assert.ok(best.pass === (best.worst.coveredPercent >= goal.coverage && best.worst.squeezeOutMm <= goal.overflow && best.reached && best.cycleOk));
  assert.ok(!byDriveUnverified(r), 'nothing passes without the final-grid check');
  // The drive knob on a dot works through pressure first.
  const byDrive = await optimizeSettings(dot, heat, { goals: goal, searchCell: 1, verify: 0, bisections: 1 });
  assert.equal(byDrive.knob.key, 'pressure');
  assert.equal(byDrive.motion.key, 'gateDuration');
  assert.ok(byDrive.candidates.every((c) => !c.pass), 'verify: 0 leaves every result unchecked, so none passes');
});
const byDriveUnverified = (r) => r.candidates.some((c) => c.pass && !c.verified);

test('nozzle matching picks standard needles sized to the bead of each pitch', async () => {
  const { searchSpace, NEEDLES } = await import('../src/optimize.js');
  const heat = { shape: 'rectangle', width: 16, depth: 16, offsetX: 0, offsetY: 0, gap: 0.5, cellSize: 1, power: 10, ...PRESS_DEFAULTS, airMode: 'vent' };
  // Volumetric PCP: flow does not depend on the needle, so the search stays fast.
  const config = { ...fromRegistry(registry, 'grease', 'P300'), mode: 'pattern', speed: 20, pathSettings: { ...heat, pattern: 'serpentine', spacing: 4, edgeInset: 2 } };
  const r = await optimizeSettings(config, heat, { goals: { coverage: 80, overflow: 6 }, tolerance: 0.1, gapTolerance: 0, nozzle: 'match', searchCell: 1, keep: 1, verify: 0, bisections: 1 });
  assert.equal(r.knob.key, 'rpm');
  const ids = new Set(NEEDLES.map((n) => n.id));
  assert.ok(r.candidates.every((c) => ids.has(c.diameter)));
  // Wider pitch carries more material per bead (shorter path), so at one inset its needle is not smaller.
  const bySpacing = new Map(r.candidates.filter((c) => c.edgeInset === 2).map((c) => [c.spacing, c.diameter]));
  const sp = searchSpace(config, heat).spacings;
  for (let k = 1; k < sp.length; k++) if (bySpacing.has(sp[k]) && bySpacing.has(sp[k - 1])) assert.ok(bySpacing.get(sp[k]) >= bySpacing.get(sp[k - 1]));
});

test('search levels: more candidates, windows, band points and finer grids; time estimate follows', async () => {
  const { SEARCH_LEVELS, planSearch, estimateSeconds, squeezeMs } = await import('../src/optimize.js');
  const heat = { shape: 'rectangle', width: 30, depth: 30, offsetX: 0, offsetY: 0, gap: 0.5, cellSize: 0.5, power: 10, ...PRESS_DEFAULTS };
  const config = { ...fromRegistry(registry, 'grease'), mode: 'pattern', pathSettings: { ...heat, pattern: 'serpentine', spacing: 5, edgeInset: 2 } };
  const plans = SEARCH_LEVELS.map((l) => planSearch(config, heat, { level: l.level }));
  for (let k = 1; k < plans.length; k++) {
    const [a, b] = [plans[k - 1], plans[k]];
    assert.ok(b.geometries >= a.geometries && b.keep > a.keep && b.coarse > a.coarse && b.fine >= a.fine, JSON.stringify([a, b]));
    assert.ok(b.searchCell < a.searchCell && b.verifyCell < a.verifyCell);
  }
  assert.ok(plans.every((p) => p.screenDoses === 2), 'every level screens at two doses in the decision zone');
  assert.equal(plans[3].band, 5);
  // Grid time grows as cells^q (q fitted between the calibration grids, at least 1.8 finer than 0.5 mm)
  // until the 90,000-cell cap.
  const cal = { tune: 200, cells: [{ cell: 1, ms: 300, n: 7000, gridCell: 1 }, { cell: 0.5, ms: 2400, n: 28000, gridCell: 0.5 }] };
  assert.ok(Math.abs(squeezeMs(cal, 0.5) - 2400) < 1, 'q = ln 8 / ln 4 = 1.5 reproduces the second point');
  assert.ok(squeezeMs(cal, 0.3) > squeezeMs(cal, 0.4) && squeezeMs(cal, 0.1) === squeezeMs(cal, 0.05), 'capped grid');
  const times = plans.map((p) => estimateSeconds(p, cal, 1));
  for (let k = 1; k < times.length; k++) assert.ok(times[k] > times[k - 1]);
  assert.ok(estimateSeconds(plans[2], cal, 4) < times[2] / 2, 'parallel workers shorten the search');
  // A real calibration on this machine: positive times, more cells on the finer grid.
  const { calibrateTask } = await import('../src/optimize.js');
  const real = calibrateTask({ config, heat, target: 0.45 * 1.4, knob: 'drive' });
  assert.ok(real.tune > 0 && real.cells[1].n > real.cells[0].n && real.cells.every((c) => c.ms > 0));
});

test('parallel evaluation finishing in any order gives the same result; partial results and stopping', async () => {
  const { evaluateTask } = await import('../src/optimize.js');
  const heat = { shape: 'rectangle', width: 14, depth: 14, offsetX: 0, offsetY: 0, gap: 0.5, cellSize: 1, power: 10, ...PRESS_DEFAULTS, airMode: 'vent' };
  const config = { ...fromRegistry(registry, 'grease'), mode: 'pattern', speed: 10, pathSettings: { ...heat, pattern: 'serpentine', spacing: 3, edgeInset: 2 } };
  const opts = { goals: { coverage: 80, overflow: 6 }, searchCell: 1, candidates: 3, keep: 2, verify: 1, bisections: 2 };
  const sequential = await optimizeSettings(config, heat, opts);
  let seed = 7;
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const scrambled = async (task) => {
    await new Promise((r) => setTimeout(r, random() * 4));
    try {
      return evaluateTask(task);
    } catch {
      return null;
    }
  };
  const partials = [];
  const parallel = await optimizeSettings(config, heat, { ...opts, evaluate: scrambled, onPartial: (p) => partials.push(p) });
  const key = (r) => r.candidates.map((c) => [c.spacing, c.edgeInset, c.factor.toFixed(6), c.pass, c.verified ?? false].join('/')).join(' ');
  assert.equal(key(parallel), key(sequential));
  assert.equal(parallel.evaluations, sequential.evaluations);
  assert.ok(partials.length >= 2 && !partials[0].complete && partials[0].candidates.every((c) => c.screenedOnly) && parallel.complete);
  // Stopping: pending evaluations reject; the search rejects and the last partial result remains.
  let n = 0;
  const stopping = async (task) => {
    if (++n > 6) throw new Error('已取消');
    return evaluateTask(task);
  };
  const seen = [];
  await assert.rejects(optimizeSettings(config, heat, { ...opts, evaluate: stopping, onPartial: (p) => seen.push(p) }), /已取消/);
  await new Promise((r) => setImmediate(r));
  assert.ok(seen.length >= 1 && seen.at(-1).candidates.length > 0 && !seen.at(-1).complete);
});

test('dose tuning: secant search reaches 0.1 % in a few simulations, range ends are exact', async () => {
  const { tuneForVolume } = await import('../src/tuning.js');
  const { simulate } = await import('../src/engine.js');
  const line = { ...fromRegistry(registry, 'grease'), mode: 'line', lineLength: 60, shutoffDistance: 0, speed: 10, diameter: 1.54 };
  for (const target of [0.06, 0.2, 0.35]) {
    const t = tuneForVolume(line, target, { key: 'pressure', lo: 10, hi: 100 });
    assert.ok(t.reached && t.simulations <= 10 && Math.abs(t.run.summary.deposited / target - 1) < 2e-3, `${target}: ${t.simulations}`);
  }
  // The deposit at exactly 100 psi is reachable (no rounding past the limit).
  const top = simulate({ ...line, pressure: 100 }).summary.deposited;
  const atTop = tuneForVolume(line, top, { key: 'pressure', lo: 10, hi: 100 });
  assert.ok(atTop.reached && atTop.config.pressure <= 100);
  // Travel speed that no longer lowers the deposit (acceleration-limited): out of range, and the least
  // extreme speed with that deposit is returned rather than the 800 mm/s end of the range.
  const pcp = { ...fromRegistry(registry, 'grease', 'P300'), mode: 'pattern', pathSettings: { shape: 'rectangle', width: 30, depth: 30, offsetX: 0, offsetY: 0, pattern: 'serpentine', spacing: 5, edgeInset: 2, spiralShape: 'auto', spiralDirection: 'outside-in' } };
  const floor = simulate({ ...pcp, speed: 800 }).summary.deposited;
  const t = tuneForVolume(pcp, floor * 0.3);
  assert.ok(!t.reached && t.config.speed < 300 && Math.abs(t.run.summary.deposited / floor - 1) < 3e-3, `${t.config.speed}`);
});

test('search variables: path type, pitch, inset and spiral start are the geometry; travel speed is a choice per geometry', async () => {
  const { SEARCH_PATTERNS, SPEED_GRID, planSearch } = await import('../src/optimize.js');
  const heat = { shape: 'rectangle', width: 30, depth: 30, offsetX: 0, offsetY: 0, gap: 0.5, cellSize: 0.5, power: 10, ...PRESS_DEFAULTS };
  const config = { ...fromRegistry(registry, 'grease'), mode: 'pattern', speed: 20, pathSettings: { ...heat, pattern: 'serpentine', spacing: 5, edgeInset: 2, spiralShape: 'auto', spiralDirection: 'outside-in' } };
  // Defaults: pitch and inset of the current pattern; travel speed is searched but adds no geometry.
  const plain = searchSpace(config, heat, 5);
  assert.deepEqual(plain.types, ['serpentine']);
  assert.ok(plain.geometries.every((g) => g.type === 'serpentine' && g.speed === undefined && g.spiralDirection === 'outside-in'));
  assert.equal(plain.geometries.length, plain.spacings.length * plain.insets.length);
  assert.ok(plain.speeds.length > 1 && plain.speeds.length <= SPEED_GRID + 1 && plain.speeds.includes(20), plain.speeds.join());
  // Every path type and spiral start searched; a user speed range gives the choices (no current value added).
  const vars = { pattern: { search: true, options: SEARCH_PATTERNS }, spiralDirection: { search: true }, speed: { search: true, min: 10, max: 40 } };
  const s = searchSpace(config, heat, 5, vars, 'drive');
  const count = (t) => s.geometries.filter((g) => g.type === t).length;
  assert.ok(s.speeds.length > 1 && s.speeds.length <= SPEED_GRID && s.speeds[0] === 10 && s.speeds.at(-1) === 40, s.speeds.join());
  assert.equal(count('point'), 1);
  assert.equal(count('line'), s.insets.length);
  assert.equal(count('star'), s.insets.length);
  assert.deepEqual([count('n'), count('perimeter')], [s.insets.length, s.insets.length], 'v3.3: the N and the outline');
  assert.equal(count('serpentine'), s.spacings.length * s.insets.length);
  assert.equal(count('spiral'), 2 * count('serpentine'));
  assert.ok(s.varies.pattern && s.varies.spiralDirection && s.varies.speed);
  assert.ok(s.geometries.filter((g) => ['line', 'star', 'n', 'perimeter', 'point'].includes(g.type)).every((g) => g.spacing == null));
  assert.equal(new Set(s.geometries.map((g) => g.key)).size, s.geometries.length, 'unique keys');
  // Travel speed cannot be searched while it is the dose knob.
  const locked = searchSpace(config, heat, 5, vars, 'motion');
  assert.ok(locked.speedLocked && !locked.varies.speed && locked.speeds.length === 1 && locked.speeds[0] === 20);
  // Fixed variables keep the current setting; a user range replaces the automatic one (no current value added).
  const fixed = searchSpace(config, heat, 5, { spacing: { search: false }, inset: { search: true, min: 3, max: 5 } });
  assert.deepEqual(fixed.spacings, [5]);
  assert.ok(fixed.insets.every((v) => v >= 3 && v <= 5) && !fixed.insets.includes(2));
  // The plan counts every geometry (speed adds none) and gives each extra path type its own dose window.
  const plan = planSearch(config, heat, { level: 2, vars, knob: 'drive' });
  assert.equal(plan.geometries, s.geometries.length);
  assert.equal(plan.keep, 4 + (SEARCH_PATTERNS.length - 1));
});

test('a search across path types gives every type a dose window; a dot uses its own dose knob', async () => {
  const heat = { shape: 'rectangle', width: 14, depth: 14, offsetX: 3, offsetY: -2, gap: 0.5, cellSize: 1, power: 10, ...PRESS_DEFAULTS, airMode: 'vent' };
  const config = { ...fromRegistry(registry, 'grease'), mode: 'pattern', speed: 10, offsetX: 40, offsetY: 30, pathSettings: { ...heat, pattern: 'serpentine', spacing: 3, edgeInset: 2, spiralShape: 'auto', spiralDirection: 'outside-in' } };
  const vars = { pattern: { search: true, options: ['serpentine', 'spiral', 'point', 'line'] }, spacing: { search: false }, inset: { search: false }, spiralDirection: { search: true } };
  const r = await optimizeSettings(config, heat, { goals: { coverage: 80, overflow: 6 }, vars, knob: 'drive', pointKnob: 'motion', searchCell: 1, keep: 1, verify: 1, bisections: 2 });
  assert.deepEqual(r.types, ['serpentine', 'spiral', 'point', 'line']);
  for (const t of r.types) assert.ok(r.candidates.some((c) => c.type === t && !c.screenedOnly), `${t} has a window`);
  assert.ok(r.candidates.some((c) => c.type === 'spiral' && c.spiralDirection === 'inside-out'));
  const dot = r.candidates.find((c) => c.type === 'point');
  assert.equal(dot.knobInfo.key, 'gateDuration');
  assert.equal(dot.motionInfo.key, 'gateDuration');
  const serp = r.candidates.find((c) => c.type === 'serpentine');
  assert.equal(serp.knobInfo.key, 'pressure');
  assert.ok(r.best.verified, 'the leader is checked on the final grid');
  // Every type's best window is checked too, not only the leader: no type is left on the coarse grid alone.
  for (const t of r.types) {
    const first = r.candidates.find((c) => c.type === t && (c.pass || c.coarsePass));
    if (first) assert.ok(first.verified, `${t}: its best window is checked`);
  }
  const { planSearch } = await import('../src/optimize.js');
  const plan = planSearch(config, heat, { vars, searchCell: 1, keep: 1, verify: 1 });
  assert.deepEqual([plan.leaders, plan.keep, plan.checked, plan.verify], [1, 4, 1, 4], JSON.stringify(plan));
  // The dot of a pattern search is placed at the heat-source centre.
  const { evaluateTask } = await import('../src/optimize.js');
  let seen = null;
  await optimizeSettings(config, heat, {
    goals: { coverage: 80, overflow: 6 },
    vars: { ...vars, pattern: { search: true, options: ['point'] } },
    pointKnob: 'motion',
    searchCell: 1,
    keep: 1,
    verify: 0,
    bisections: 1,
    evaluate: async (task) => {
      seen = task.config;
      try {
        return evaluateTask(task);
      } catch {
        return null;
      }
    },
  });
  assert.ok(seen.mode === 'point' && seen.offsetX === 3 && seen.offsetY === -2 && !seen.pathSettings);
});

test('ranking within 1 % of material prefers the less stretched bead, then the shorter cycle', async () => {
  const { beadDeviation } = await import('../src/optimize.js');
  assert.equal(beadDeviation({ speedRatio: 1.2, drags: false }), 0);
  assert.ok(beadDeviation({ speedRatio: 4 }) < beadDeviation({ speedRatio: 17 }));
  assert.ok(beadDeviation({ speedRatio: 0.3 }) > 0 && beadDeviation({ speedRatio: 1, drags: true }) === 1);
});

test('a pass whose worst overflow is within the calculation noise of the limit is marginal and ranks after the steady passes of its band', async () => {
  const { passMargin, resultOrder } = await import('../src/optimize.js');
  const g = { coverage: 95, overflow: 3 };
  // Under a glass plate the noise of the overflow is 0.3 cells, beside a component 0.1 (overflow.js interpolates).
  const at = (left, cell, plate) => passMargin({ coveredPercent: 95.3, squeezeOutMm: g.overflow - left }, g, cell, plate).marginal;
  assert.ok(at(0.08, 0.3, 'glass') && !at(0.1, 0.3, 'glass') && !at(0.15, 0.3, 'glass'));
  assert.ok(at(0.02, 0.3, 'part') && !at(0.04, 0.3, 'part') && at(0.08, 1, 'part') && at(0.08, 0.3), 'a record without a plate is one with the glass plate');
  // Coverage sits on the goal by construction (nominal = left window edge / (1 - tolerance)): never marginal.
  const m = passMargin({ coveredPercent: 95.01, squeezeOutMm: 2 }, g, 0.3);
  assert.ok(!m.marginal && Math.abs(m.coverage - 0.01) < 1e-9 && Math.abs(m.coverageNoise - 0.15) < 1e-12);
  // The star-only case of a user: one material band; #1 has the least stretched bead but 0.1 mm of overflow left.
  const pass = (id, ml, ratio, cycle, worstOvf) => ({
    id,
    depositedMl: ml,
    bead: { speedRatio: ratio, drags: false },
    cycle,
    headroom: true,
    robust: true,
    reached: true,
    cycleOk: true,
    verified: true,
    marginal: passMargin({ coveredPercent: 95.2, squeezeOutMm: worstOvf }, g, 0.5).marginal,
  });
  const list = [pass(1, 0.049, 2.6, 20, 2.9), pass(2, 0.0487, 2.7, 20.8, 2.4), pass(3, 0.0485, 3, 19.4, 2.4), pass(4, 0.0491, 3, 20.1, 2.3)];
  const order = (rows, settled) => [...rows].sort(resultOrder(rows, { goals: g, settled })).map((c) => c.id);
  assert.deepEqual(order(list, false), [1, 2, 3, 4], 'choosing what to check ignores margins');
  assert.deepEqual(order(list, true), [2, 3, 4, 1]);
  // Only within a material band: a steady pass laying 5 % more glue still ranks after the marginal one.
  const wider = [pass(1, 0.049, 2.6, 20, 2.9), pass(5, 0.049 * 1.05, 1.2, 15, 2)];
  assert.deepEqual(order(wider, true), [1, 5]);
  // Results that do not pass keep their order by how far they miss.
  const miss = { id: 6, depositedMl: 0.04, coveredPercent: 90, squeezeOutMm: 1, robust: false, reached: true, cycleOk: true };
  assert.deepEqual(order([miss, ...list], true).at(-1), 6);
});
