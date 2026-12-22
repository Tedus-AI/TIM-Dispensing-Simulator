// v3.2: files and browser storage are read field by field, so nothing but numbers in range, known words and
// plain text reaches the page.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fromRegistry, simulate } from '../src/engine.js';
import { estimateCompression, PRESS_DEFAULTS } from '../src/compression.js';
import { metricsOf, OPTIMIZE_DEFAULTS } from '../src/optimize.js';
import { GOAL_DEFAULTS } from '../src/goals.js';
import { readSettings, readScenario, readGoals, readOptimizer, readTolerance, bondLineFromRise } from '../src/settings-check.js';

const registry = JSON.parse(readFileSync(new URL('../../data/engineering_defaults_v0.3.json', import.meta.url)));
const heat = { shape: 'rectangle', width: 16, depth: 16, offsetX: 0, offsetY: 0, gap: 0.3, cellSize: 1, power: 40, ...PRESS_DEFAULTS, viscosity: null, flowIndex: null, yieldStress: null };
const pattern = { pattern: 'n', spacing: 5, edgeInset: 2, spiralShape: 'auto', spiralDirection: 'outside-in' };
const defaults = { heat, pattern };
const config = (material = 'grease', architecture = 'R75') => ({ ...fromRegistry(registry, material, architecture), mode: 'pattern' });
const json = (v) => JSON.parse(JSON.stringify(v));
const EVIL = '"><img src=x onerror=alert(1)>';
/** Every string anywhere in a value. */
const strings = (v) => (typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(strings) : []);

test('a configuration written by the page is read back without losing anything', () => {
  for (const material of ['putty', 'grease'])
    for (const architecture of ['R75', 'P300']) {
      const c = { ...config(material, architecture), speed: 33, standoff: 1.5, endDwell: 0.2, endMotion: 'diagonal', cornerMode: 'off' };
      const h = { ...heat, shape: 'circle', holdTime: 120, viscosity: 900, flowIndex: 0.4, yieldStress: 20, airMode: 'vent' };
      const p = { ...pattern, pattern: 'spiral', spacing: 2.5, spiralDirection: 'inside-out' };
      const read = readSettings(json({ config: c, heatSource: h, pattern: p }), registry, defaults);
      assert.deepEqual(read, { config: c, heat: h, pattern: p, problems: [] });
      assert.deepEqual(readSettings(json({ config: c, heat: h, pattern: p }), registry, defaults).heat, h, 'a session calls it heat');
    }
  // The mesh is not stored, only what it was.
  const file = { name: 'cover.stl', sha256: 'ab', sourceUnit: 'mm', up: 'Z', unitFactorToMm: 1 };
  assert.deepEqual(readSettings(json({ config: { ...config(), workpieceKind: 'imported', workpieceFile: file } }), registry, defaults).config.workpieceFile, file);
});

test('text, markup and numbers out of range do not get through any field', () => {
  const base = { config: config(), heatSource: heat, pattern };
  const attacks = [
    ...Object.keys(base.config).map((k) => ['config', k]),
    ...Object.keys(heat).map((k) => ['heatSource', k]),
    ...Object.keys(pattern).map((k) => ['pattern', k]),
  ];
  for (const [part, key] of attacks) {
    const raw = json(base);
    raw[part][key] = EVIL;
    const read = readSettings(raw, registry, defaults);
    if (key === 'material' || key === 'architecture') assert.equal(read, null);
    else {
      assert.ok(!strings(read.config).concat(strings(read.heat), strings(read.pattern)).some((t) => t.includes('<')), `${part}.${key}`);
      // The label of a profile and the workpiece are not taken from the file at all.
      if (!['profile', 'workpieceKind', 'workpieceFile'].includes(key)) assert.ok(read.problems.some((p) => p.startsWith(`${part}.${key} `)), `${part}.${key} is reported`);
    }
  }
  for (const [part, key, value] of [['heatSource', 'gap', -1], ['heatSource', 'gap', null], ['heatSource', 'width', 0], ['heatSource', 'power', '40'], ['config', 'speed', 1e9], ['pattern', 'spacing', 0], ['pattern', 'pattern', '__proto__']]) {
    const raw = json(base);
    raw[part][key] = value;
    const read = readSettings(raw, registry, defaults);
    assert.equal(read.problems.length, 1, `${part}.${key} = ${value}`);
    assert.equal((part === 'heatSource' ? read.heat : read[part])[key], { heatSource: heat, pattern, config: fromRegistry(registry, 'grease') }[part][key], 'the default stands in');
  }
  // Unknown fields are dropped, missing ones take their default, and a file for something else is refused.
  const extra = json(base);
  extra.config.extra = EVIL;
  delete extra.heatSource.holdTime;
  const read = readSettings(extra, registry, defaults);
  assert.ok(!('extra' in read.config) && read.heat.holdTime === 0 && !read.problems.length);
  for (const raw of [null, {}, { config: null }, { config: { material: 'toString', architecture: 'R75' } }, []]) assert.equal(readSettings(raw, registry, defaults), null);
  assert.equal(readSettings({ ...json(base), heatSource: 'x' }, registry, defaults).problems.length, 1);
});

const scenario = () => {
  const c = { ...config(), pathSettings: { ...pattern, shape: heat.shape, width: heat.width, depth: heat.depth, offsetX: 0, offsetY: 0 } };
  const run = simulate(c);
  return { id: 'a', name: '情境 1', savedAt: '2026-12-01T00:00:00.000Z', source: '手動設定', config: c, heat, pattern, metrics: metricsOf(run, estimateCompression(run, heat)) };
};

test('scenarios: a saved one comes back as it was, a tampered one is refused with a reason', () => {
  const x = scenario();
  const { scenario: back, problems } = readScenario(json(x), registry, defaults, 'new');
  assert.deepEqual(problems, []);
  assert.equal(back.id, 'new');
  for (const k of ['depositedMl', 'coveredPercent', 'squeezeOutMm', 'rise', 'pressTime', 'bondLineMm', 'gapMm', 'stalled', 'voidCount']) assert.equal(back.metrics[k], x.metrics[k], k);
  assert.deepEqual(back.config, x.config);
  for (const key of ['voidCount', 'coveredPercent', 'depositedMl', 'cycle']) {
    const bad = json(x);
    bad.metrics[key] = EVIL;
    const r = readScenario(bad, registry, defaults, 'new');
    assert.ok(r.scenario === null && r.problems[0].startsWith(`metrics.${key}`), key);
  }
  const named = json(x);
  Object.assign(named, { name: EVIL, id: EVIL, savedAt: EVIL });
  const r = readScenario(named, registry, defaults, 'new').scenario;
  assert.ok(r.id === 'new' && Number.isFinite(Date.parse(r.savedAt)) && r.name === EVIL, 'a name is free text: the page escapes it');
  for (const raw of [null, 5, {}, { config: x.config }]) assert.equal(readScenario(raw, registry, defaults, 'new').scenario, null);
});

test('scenarios from before v3.2: the bond line follows from the saved rise', () => {
  const x = scenario();
  const old = json(x);
  for (const k of ['bondLineMm', 'gapMm', 'stalled']) delete old.metrics[k];
  assert.ok(Math.abs(bondLineFromRise({ ...x, metrics: old.metrics }) - heat.gap) < 1e-9);
  assert.equal(readScenario(old, registry, defaults, 'n').scenario.metrics.stalled, null, 'it had reached the spacer');
  // Stopped by the hold time.
  const h = { ...heat, gap: 0.05, holdTime: 2 };
  const run = simulate(x.config);
  const m = json(metricsOf(run, estimateCompression(run, h)));
  assert.equal(m.stalled, 'time');
  const { bondLineMm, gapMm, stalled, ...before } = m;
  const back = readScenario({ ...json(x), heat: h, metrics: before }, registry, defaults, 'n').scenario.metrics;
  assert.ok(back.stalled === 'time' && Math.abs(back.bondLineMm - bondLineMm) < 1e-6, `${back.stalled} ${back.bondLineMm} vs ${bondLineMm}`);
  // Nothing to go by: said to be unknown, never taken as reached.
  assert.equal(readScenario({ ...json(old), heat: { ...heat, power: 0 }, metrics: { ...old.metrics, rise: 0 } }, registry, defaults, 'n').scenario.metrics.stalled, 'unknown');
});

test('preferences kept in the browser fall back field by field', () => {
  assert.deepEqual(readGoals(null), GOAL_DEFAULTS);
  assert.deepEqual(readGoals({ coverage: 90, overflow: 5 }), { ...GOAL_DEFAULTS, coverage: 90, overflow: 5 }, 'goals saved before v3.2');
  assert.deepEqual(readGoals({ coverage: EVIL, overflow: 2, rise: 1.5, pressTime: 0 }), { ...GOAL_DEFAULTS, overflow: 2, rise: 1.5 });
  assert.deepEqual(readTolerance({ dose: 0.05, gap: EVIL }), { dose: 0.05, gap: null });
  const o = readOptimizer({ tolerance: 0.2, nozzle: EVIL, dose: [1, EVIL], level: 3, vars: { spacing: { search: false, min: EVIL, max: 6 }, pattern: { search: true, options: ['star', EVIL] }, x: 1 } });
  assert.equal(o.tolerance, 0.2);
  assert.equal(o.level, 3);
  assert.equal(o.nozzle, OPTIMIZE_DEFAULTS.nozzle);
  assert.deepEqual(o.dose, OPTIMIZE_DEFAULTS.dose);
  assert.deepEqual(o.vars.spacing, { search: false, min: null, max: 6 });
  assert.deepEqual(o.vars.pattern.options, ['star']);
  assert.ok(!('x' in o.vars));
});
