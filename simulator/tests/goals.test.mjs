// v3.2: one judge for every verdict — the plate must reach the spacer, rise and press time can be limited —
// and a finished search or tolerance check judged again when the goals change.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fromRegistry, simulate } from '../src/engine.js';
import { estimateCompression, PRESS_DEFAULTS } from '../src/compression.js';
import { GOAL_DEFAULTS, judge, tighter, sameGoals, missedLow, missedHigh } from '../src/goals.js';
import { optimizeSettings, rejudge, metricsOf, estimateWindow } from '../src/optimize.js';
import { toleranceRow, toleranceVerdict, judgeTolerance } from '../src/tolerance.js';
import { goalsText, missedAll, pressTimeText, VERDICTS } from '../src/ui/verdicts.js';

const registry = JSON.parse(readFileSync(new URL('../../data/engineering_defaults_v0.3.json', import.meta.url)));
const good = { depositedMl: 0.5, coveredPercent: 97, squeezeOutMm: 2, stalled: null, bondLineMm: 0.05, gapMm: 0.05, rise: 0.7, pressTime: 40 };

test('a plate that stopped above the spacer never passes, whatever its coverage', () => {
  assert.equal(judge(good).pass, true);
  for (const stalled of ['time', 'yield']) {
    const j = judge({ ...good, stalled, bondLineMm: 0.119 });
    assert.equal(j.pass, false);
    assert.ok(!j.seated && !j.unknown && Math.abs(j.thick - 0.069) < 1e-12);
    assert.equal(missedAll(j), VERDICTS.seat.label);
  }
  // A result that does not say where the plate ended cannot pass either, and is called what it is.
  const { stalled: _, ...silent } = good;
  for (const m of [silent, { ...good, stalled: 'unknown' }]) {
    const j = judge(m);
    assert.ok(!j.pass && j.unknown);
    assert.equal(missedAll(j), '膠層未記錄');
  }
  // The thicker the joint, the further it misses.
  assert.ok(judge({ ...good, stalled: 'time', bondLineMm: 0.119 }).deficit > judge({ ...good, stalled: 'time', bondLineMm: 0.06 }).deficit);
});

test('rise and press time only count when a limit is set', () => {
  const m = { ...good, rise: 1.5, pressTime: 10365 };
  assert.equal(judge(m).pass, true);
  const j = judge(m, { ...GOAL_DEFAULTS, rise: 1.2, pressTime: 600 });
  assert.ok(!j.pass && Math.abs(j.hot - 0.3) < 1e-12 && j.slow === 9765);
  assert.equal(missedAll(j), '溫升超 0.30 °C・壓合超 2.7 小時');
  assert.equal(judge(m, { ...GOAL_DEFAULTS, rise: 1.5, pressTime: 10365 }).pass, true, 'on the limit is within it');
  // Nothing covered: an infinite rise is a finite miss, so such rows still have an order.
  assert.ok(Number.isFinite(judge({ ...good, coveredPercent: 0, rise: Infinity }, { ...GOAL_DEFAULTS, rise: 1 }).deficit));
  assert.equal(goalsText(GOAL_DEFAULTS), '覆蓋 ≥ 95%、溢膠 ≤ 3 mm、膠層壓到墊片');
  assert.equal(goalsText({ ...GOAL_DEFAULTS, rise: 1.2, pressTime: 900 }), '覆蓋 ≥ 95%、溢膠 ≤ 3 mm、膠層壓到墊片、溫升 ≤ 1.2 °C、壓合 ≤ 15 分');
  assert.deepEqual([4.23, 300, 599, 3600, 10365].map(pressTimeText), ['4.2 s', '300 s', '599 s', '60 分', '2.9 小時']);
});

test('goals compare: tighter in any of them, the same when an unset limit is written differently', () => {
  const g = { coverage: 95, overflow: 3, rise: null, pressTime: null };
  assert.ok(tighter({ ...g, coverage: 96 }, g) && tighter({ ...g, overflow: 2 }, g) && tighter({ ...g, rise: 2 }, g) && tighter({ ...g, pressTime: 60 }, g));
  assert.ok(!tighter({ ...g, coverage: 90, overflow: 4 }, g));
  assert.ok(tighter({ ...g, coverage: 90, overflow: 1 }, g), 'looser in one and tighter in another is tighter');
  assert.ok(sameGoals(g, { coverage: 95, overflow: 3 }) && !sameGoals(g, { ...g, rise: 5 }));
});

test('each miss is put on the side of the dose window that causes it', () => {
  const g = { coverage: 95, overflow: 3, rise: 1, pressTime: 60 };
  assert.deepEqual(missedLow({ ...good, coveredPercent: 80, rise: 1.4 }, g), ['coverage', 'rise']);
  // Off the spacer the rise comes from the thick bond line: too much glue, not too little.
  assert.deepEqual(missedLow({ ...good, rise: 1.4, stalled: 'time' }, g), []);
  assert.deepEqual(missedHigh({ ...good, squeezeOutMm: 4, stalled: 'yield', pressTime: 90 }, g), ['overflow', 'seat', 'pressTime']);
  // The screening estimate follows the same rules.
  const at = (factor, more) => ({ ...good, reached: true, factor, ...more });
  const pts = [at(1, { coveredPercent: 96, squeezeOutMm: 1, pressTime: 20 }), at(1.5, { coveredPercent: 99, squeezeOutMm: 2, pressTime: 200 })];
  const open = { coverage: 95, overflow: 3 };
  assert.ok(estimateWindow(pts, open, 0.1).feasible);
  assert.ok(!estimateWindow(pts, { ...open, pressTime: 21 }, 0.1).feasible, 'the press time closes the window just above the lower dose');
  assert.ok(!estimateWindow([pts[0], { ...pts[1], stalled: 'time' }].map((p) => (p.factor === 1 ? { ...p, stalled: 'time' } : p)), open, 0.1).feasible);
  assert.ok(!estimateWindow(pts, { ...open, rise: 0.5 }, 0.1).feasible, 'too hot even fully covered');
});

// The case of the review: a thin gap that a short hold cannot close, on a coarse grid so it runs in seconds.
const heat = { shape: 'rectangle', width: 16, depth: 16, offsetX: 0, offsetY: 0, gap: 0.05, cellSize: 1, power: 40, ...PRESS_DEFAULTS, airMode: 'vent' };
const config = { ...fromRegistry(registry, 'grease'), mode: 'pattern', speed: 14, diameter: 0.84, pathSettings: { ...heat, pattern: 'n', spacing: 5, edgeInset: 2 } };
const goals = { coverage: 80, overflow: 6 };
const options = { goals, tolerance: 0.1, gapTolerance: 0, nozzle: 'fixed', vars: { spacing: { search: false }, inset: { search: false }, speed: { search: false } }, searchCell: 1, keep: 1, verify: 1, bisections: 3 };

test('the search does not recommend a joint that is thicker than the gap', async () => {
  const free = await optimizeSettings(config, heat, options);
  const best = free.candidates[0];
  assert.ok(best.pass && best.worst.stalled === null, JSON.stringify(best.worst));
  assert.ok(Math.abs(best.worst.bondLineMm - heat.gap) < 1e-12 && best.worst.pressTime > 1);
  // The same joint with a hold far shorter than the press needs: covered, no overflow, and not on the spacer.
  const hold = best.worst.pressTime / 20;
  const short = await optimizeSettings(config, { ...heat, holdTime: hold }, options);
  assert.ok(short.candidates.every((c) => !c.pass));
  const row = short.candidates[0];
  assert.ok(row.stalled === 'time' && row.bondLineMm > heat.gap * 1.05, `${row.stalled} ${row.bondLineMm}`);
  assert.ok(row.rise > best.rise);
  assert.ok(row.highBy.includes('seat'), 'the window says what closed it');
  // The press-time goal does the same without a hold limit.
  const timed = await optimizeSettings(config, heat, { ...options, goals: { ...goals, pressTime: hold } });
  assert.ok(timed.candidates.every((c) => !c.pass) && timed.candidates[0].slow > 0);
  // And a rise limit below what the filled gap gives is not met by any dose.
  const cool = await optimizeSettings(config, heat, { ...options, goals: { ...goals, rise: best.rise / 3 } });
  assert.ok(cool.candidates.every((c) => !c.pass) && cool.candidates[0].hot > 0);

  // Changing the goals afterwards judges the finished search again, without running anything.
  const w = best.worst;
  const same = rejudge(free, { goals: { ...goals, rise: null } });
  assert.equal(same.changed, null);
  const strict = rejudge(free, { goals: { ...goals, coverage: Math.min(100, w.coveredPercent + 0.5) } });
  assert.ok(strict.changed.goals && !strict.candidates[0].pass && strict.candidates[0].short > 0, 'a tighter target is no longer met');
  assert.deepEqual(strict.searched.goals, goals);
  const stillGood = rejudge(free, { goals: { ...goals, overflow: w.squeezeOutMm + 1e-6 } });
  assert.ok(stillGood.candidates[0].pass, 'the band was computed, so meeting a tighter limit is known');
  assert.ok(stillGood.candidates[0].marginal, 'right on the new limit is marginal');
  // The limits of rise and press time, and the cycle, are looked at too.
  assert.ok(!rejudge(free, { goals: { ...goals, pressTime: w.pressTime / 2 } }).candidates[0].pass);
  assert.ok(!rejudge(free, { cycleLimit: best.cycle / 2 }).candidates[0].pass);
  // A wider tolerance than the one checked: neither pass nor fail until it is searched.
  const wide = rejudge(free, { tolerance: 0.2 }).candidates[0];
  assert.ok(!wide.pass && wide.recheck);
  assert.ok(rejudge(free, { tolerance: 0.05 }).candidates[0].pass, 'a narrower one lies inside the checked band');
  // Looser goals let a checked miss pass; the original result is left as it was.
  const loose = rejudge(short, { goals: { coverage: 50, overflow: 20 } });
  assert.ok(loose.candidates.every((c) => !c.pass), 'no goal can be loosened enough for a plate off the spacer');
  assert.ok(best.pass && free.candidates[0] === best);
});

test('rows known only from the search grid are marked for a new search instead of passing', () => {
  const row = (more) => ({ ...good, cycle: 5, reached: true, needleClear: true, robust: true, factor: 1, bead: {}, ...more });
  const result = { goals: { ...GOAL_DEFAULTS }, tolerance: 0.1, cycleLimit: null, cycleRef: 30, verifyCell: 0.5, candidates: [row({ cycleOk: true }), row({ cycleOk: true, robust: false }), row({ cycleOk: true, robust: false, screenedOnly: true })] };
  const strict = rejudge(result, { goals: { ...GOAL_DEFAULTS, overflow: 2.5 } }).candidates;
  assert.ok(strict.every((c) => !c.pass && !c.coarsePass));
  assert.equal(strict.filter((c) => c.recheck).length, 1, 'only the row whose window was wide enough');
  const loose = rejudge(result, { goals: { ...GOAL_DEFAULTS, overflow: 6 } }).candidates;
  assert.ok(loose[0].coarsePass && !loose[0].recheck, 'a window for tighter goals still holds');
  assert.equal(loose.filter((c) => c.recheck).length, 1, 'a window that was too narrow may be wide enough now');
});

test('the tolerance check is judged again by the current goals, and needs the spacer in every case', () => {
  const run = simulate({ ...config, pressure: 60 });
  const squeeze = estimateCompression(run, { ...heat, gap: 0.3 });
  const m = metricsOf(run, squeeze);
  assert.deepEqual([m.gapMm, m.bondLineMm, m.stalled], [0.3, 0.3, null]);
  const c = { id: 'nominal', label: '標稱', dose: 1, gap: 0.3 };
  const row = toleranceRow(c, squeeze, { coverage: 100, overflow: 0 });
  assert.equal(row.pass, false);
  const again = judgeTolerance([row], { coverage: 0, overflow: 100 });
  assert.equal(again[0].pass, true);
  assert.equal(toleranceVerdict(again).pass, true);
  const off = judgeTolerance([again[0], { ...row, label: '膠多・間隙小', stalled: 'yield', bondLineMm: 0.35 }], { coverage: 0, overflow: 100 });
  const v = toleranceVerdict(off);
  assert.ok(!v.pass && !v.seated);
  assert.deepEqual(v.offSpacer, ['膠多・間隙小']);
  assert.equal(missedAll(v), VERDICTS.seat.label, 'a failed check always says what failed');
});
