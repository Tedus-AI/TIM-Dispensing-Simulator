// v3.4: every paste starts from settings that meet the goals, a changed path keeps the amount of glue, untouched old
// defaults are recognised, and the short wordings the result column is built from.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fromRegistry, simulate } from '../src/engine.js';
import { estimateCompression, PRESS_DEFAULTS, NEW_PLATE } from '../src/compression.js';
import { GOAL_DEFAULTS, judge } from '../src/goals.js';
import { metricsOf } from '../src/optimize.js';
import { applyRecipe, isOldDefault, keepDose, RECIPE_DOSE, RECIPE_GAP, RECIPE_PATTERN, recipeConfig, requirementMl } from '../src/recipes.js';
import { readDose, readScenario } from '../src/settings-check.js';
import { issueParts, pressTimeOf, pressTimeParts, pressTimeText } from '../src/ui/verdicts.js';

const registry = JSON.parse(readFileSync(new URL('../../data/engineering_defaults_v0.3.json', import.meta.url)));
const PAIRS = [['putty', 'R75'], ['putty', 'P300'], ['grease', 'R75'], ['grease', 'P300']];
const heatOf = (material, extra = {}) => ({ shape: 'rectangle', width: 30, depth: 30, offsetX: 0, offsetY: 0, gap: RECIPE_GAP[material], cellSize: 0.5, power: 25, viscosity: null, flowIndex: null, yieldStress: null, ...PRESS_DEFAULTS, plate: NEW_PLATE, ...extra });
const withPath = (config, heat, pattern = RECIPE_PATTERN) => {
  const c = { ...config, mode: 'pattern', pathSettings: { shape: heat.shape, width: heat.width, depth: heat.depth, offsetX: 0, offsetY: 0, ...pattern } };
  return { ...c, surfaceZ: c.fixtureHeight + c.thickness };
};
const doseOf = (run, heat) => run.summary.deposited / requirementMl(heat);

for (const [material, architecture] of PAIRS)
  test(`starting settings of ${material} on ${architecture} lay the recipe dose and meet the goals`, () => {
    const heat = heatOf(material);
    const run = simulate(withPath(recipeConfig(registry, material, architecture), heat));
    const dose = doseOf(run, heat);
    // A screw pump at its slowest speed still lays several times what a 0.05 mm film needs.
    if (material === 'grease' && architecture === 'P300') assert.ok(dose > 4 && dose < 6, `${dose}×`);
    else assert.ok(Math.abs(dose - RECIPE_DOSE) < 0.01, `${dose}×`);
    const press = estimateCompression(run, heat);
    const j = judge(metricsOf(run, press, heat), GOAL_DEFAULTS);
    assert.ok(j.pass, JSON.stringify(j));
  });

test('the gap given for Tgrease is 0.05 mm', () => {
  assert.equal(RECIPE_GAP.grease, 0.05);
  assert.equal(RECIPE_GAP.putty, 0.5);
});

test('a whole recipe keeps calibrated values, and the gap when the mechanism sets it', () => {
  const heat = heatOf('putty');
  const paste = withPath({ ...fromRegistry(registry, 'grease', 'R75'), viscosity: 1800, flowIndex: 0.5 }, heat);
  const all = applyRecipe(paste, heat);
  assert.equal(all.heat.gap, 0.05);
  assert.equal(all.config.viscosity, 1800);
  assert.equal(all.config.flowIndex, 0.5);
  assert.ok(all.reached && Math.abs(doseOf(all.run, all.heat) - RECIPE_DOSE) < 0.01);
  const kept = applyRecipe(withPath(fromRegistry(registry, 'grease', 'R75'), heat), heat, { keepGap: true });
  assert.equal(kept.heat.gap, 0.5);
  assert.ok(kept.reached && Math.abs(doseOf(kept.run, kept.heat) - RECIPE_DOSE) < 0.01);
  assert.equal(heat.gap, 0.5, 'the settings passed in stay as they are');
});

test('changing the pattern keeps the dose; going back gives the first settings again', () => {
  const heat = heatOf('putty');
  const start = withPath(recipeConfig(registry, 'putty', 'R75'), heat);
  const ml = simulate(start).summary.deposited;
  let config = start;
  let keep = { ml, speed: null };
  for (const pattern of ['perimeter', 'star', 'line', 'n', 'serpentine', 'spiral']) {
    const next = withPath(config, heat, { ...RECIPE_PATTERN, pattern });
    const t = keepDose(next, keep);
    assert.ok(t.reached, pattern);
    assert.ok(Math.abs(t.run.summary.deposited - ml) < ml * 0.005, `${pattern}: ${t.run.summary.deposited} mL`);
    ({ config, keep } = t);
  }
  assert.equal(config.speed, start.speed);
  assert.ok(Math.abs(config.pressure - start.pressure) < 0.3, `${config.pressure} psi`);
});

test('only untouched defaults of earlier versions are replaced', () => {
  const old = (architecture, config = {}, heat = {}, pattern = {}) => ({
    config: { ...fromRegistry(registry, 'putty', architecture), mode: 'pattern', ...config },
    heat: { shape: 'rectangle', width: 30, depth: 30, gap: 0.5, offsetX: 0, offsetY: 0, ...heat },
    pattern: { pattern: 'n', edgeInset: 2, spacing: 6, ...pattern },
  });
  assert.ok(isOldDefault(old('R75'), registry));
  assert.ok(isOldDefault(old('P300'), registry));
  assert.ok(isOldDefault(old('R75', { shutoffDistance: 10 }), registry), 'the default up to v3.0');
  assert.ok(!isOldDefault(old('R75', { pressure: 80 }), registry));
  assert.ok(!isOldDefault(old('R75', {}, { width: 40 }), registry));
  assert.ok(!isOldDefault(old('R75', {}, { gap: 0.3 }), registry));
  assert.ok(!isOldDefault(old('R75', {}, {}, { pattern: 'spiral' }), registry));
  assert.ok(!isOldDefault({}, registry) && !isOldDefault(null, registry));
});

test('saved preferences and scenarios: the switch that keeps the dose, and air that holds the plate', () => {
  const defaults = { value: 1.3, unit: 'factor', knob: 'drive', pointKnob: 'motion', auto: true };
  assert.equal(readDose({ value: 2 }, defaults).auto, true, 'on when an earlier version did not save it');
  assert.equal(readDose({ auto: false }, defaults).auto, false);
  assert.equal(readDose({ auto: 'no' }, defaults).auto, true);

  const heat = heatOf('putty', { width: 12, depth: 12 });
  const run = simulate(withPath(recipeConfig(registry, 'putty', 'R75'), heat));
  const metrics = metricsOf(run, estimateCompression(run, { ...heat, cellSize: 1 }), heat);
  const saved = { name: 'a', savedAt: '2026-12-01T00:00:00.000Z', config: run.config, heat, pattern: RECIPE_PATTERN, metrics: { ...metrics, airHeld: true } };
  const read = (raw) => readScenario(JSON.parse(JSON.stringify(raw)), registry, { heat, pattern: RECIPE_PATTERN }, 'x');
  const back = read(saved);
  assert.deepEqual(back.problems, []);
  assert.equal(back.scenario.metrics.airHeld, true);
  delete saved.metrics.airHeld;
  assert.equal(read(saved).scenario.metrics.airHeld, false, 'older scenarios did not record it');
});

test('press time in words: the unit follows the size, held air makes it a rough figure', () => {
  assert.equal(pressTimeText(46.2), '46 s');
  assert.match(pressTimeText(11164), /3\.1 小時/);
  assert.match(pressTimeText(457 * 86400), /天/);
  assert.equal(pressTimeOf({ pressTime: 2.9, airHeld: true }), '約 3 s');
  assert.equal(pressTimeOf({ pressTime: 2.9, airHeld: false }), pressTimeText(2.9));
  assert.equal(pressTimeParts(46.2).length, 2);
});

test('every issue of the squeeze gets a short heading and keeps its full text', () => {
  const heat = heatOf('grease', { cellSize: 1, yieldStress: 3000, pressKgf: 1 });
  const seen = [];
  const look = (material, h, pattern) => {
    const { run } = keepDose(withPath(recipeConfig(registry, material, 'R75'), h, pattern), { ml: RECIPE_DOSE * requirementMl(h) });
    seen.push(...run.issues, ...estimateCompression(run, h).issues);
  };
  look('grease', heatOf('grease', { cellSize: 1 }));
  look('grease', heat);
  look('grease', heatOf('grease', { cellSize: 1, gap: 0.03 }));
  look('grease', heatOf('grease', { cellSize: 1, holdTime: 60 }));
  look('putty', heatOf('putty'), { ...RECIPE_PATTERN, pattern: 'perimeter' });
  look('putty', heatOf('putty', { cellSize: 1 }));
  const titles = new Set();
  for (const text of seen) {
    const { title, text: full } = issueParts(text);
    assert.equal(full, text);
    assert.ok(title.length > 3 && title.length <= 24, `「${title}」 (${title.length})`);
    titles.add(title);
  }
  const has = (pattern) => assert.ok([...titles].some((t) => pattern.test(t)), `${pattern} in ${[...titles].join('｜')}`);
  has(/^壓不到墊片$/);
  has(/^壓到墊片要 .*(分|小時)/);
  has(/^保壓時間不夠/);
  has(/^空氣撐住壓板/);
  has(/^間隙 0\.05 mm 接近/);
  has(/^間隙比膠的最薄極限/);
  has(/^熱源內夾氣 \d+ 處/);
});
