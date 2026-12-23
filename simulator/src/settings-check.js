// Settings that come from outside the page — an imported file, or what an earlier visit left in the browser —
// are read field by field (v3.2): only known fields are taken, each must have its type and lie in its range, and
// a field that does not is replaced by its default and listed in `problems`. What goes on to the page is then
// always a finite number, one of the known words, or a short plain text; the page still escapes it on output.
import { fromRegistry, PARAMETER_RANGES } from './engine.js';
import { PRESS_DEFAULTS, AIR_MODES } from './compression.js';
import { MATERIALS } from './materials.js';
import { GOAL_DEFAULTS } from './goals.js';
import { OPTIMIZE_DEFAULTS, OBJECTIVES, VARS_DEFAULT, SEARCH_PATTERNS, SEARCH_LEVELS } from './optimize.js';
import { TOLERANCE_DEFAULTS } from './tolerance.js';
import { PLATES, plateOf } from './overflow.js';

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const plainText = (v, max = 80) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, max) : '');

const number = (min, max, { orNull = false, above = false } = {}) => ({
  ok: (v) => (orNull && v === null) || (typeof v === 'number' && Number.isFinite(v) && (above ? v > min : v >= min) && v <= max),
  needs: `需為 ${min}–${max} 的數值${orNull ? '或留空' : ''}`,
});
const oneOf = (...words) => ({ ok: (v) => words.includes(v), needs: `需為 ${words.join('、')} 其中之一` });

/** The fields of `spec` taken from `raw`; missing ones take their default, invalid ones too and are reported. */
function readFields(raw, spec, defaults, where, problems) {
  const out = { ...defaults };
  if (raw === undefined || raw === null) return out;
  if (!isObject(raw)) {
    problems.push(`${where} 格式不對`);
    return out;
  }
  for (const [key, rule] of Object.entries(spec)) {
    if (raw[key] === undefined) continue;
    if (rule.ok(raw[key])) out[key] = raw[key];
    else problems.push(`${where}.${key} ${rule.needs}`);
  }
  return out;
}

const CONFIG_WORDS = {
  mode: oneOf('line', 'point', 'pattern'),
  endMotion: oneOf('vertical', 'diagonal', 'liftThenBack', 'legacy'),
  cornerMode: oneOf('junction', 'off'),
};
const FREE_NUMBER = number(-1e6, 1e6);
export const HEAT_FIELDS = Object.freeze({
  shape: oneOf('rectangle', 'circle'),
  width: number(0, 1000, { above: true }),
  depth: number(0, 1000, { above: true }),
  offsetX: number(-1000, 1000),
  offsetY: number(-1000, 1000),
  gap: number(0.02, 10),
  cellSize: number(0.2, 10),
  power: number(0, 10000),
  airMode: oneOf(...AIR_MODES),
  plate: oneOf(...PLATES),
  pressKgf: number(0.01, 5000),
  pressSpeed: number(0.01, 100),
  settleTime: number(0, 3600),
  holdTime: number(0, 86400, { orNull: true }),
  viscosity: number(1, 1e7, { orNull: true }),
  flowIndex: number(0.1, 1.2, { orNull: true }),
  yieldStress: number(0, 1e6, { orNull: true }),
});
export const PATTERN_FIELDS = Object.freeze({
  pattern: oneOf('point', 'line', 'n', 'serpentine', 'spiral', 'perimeter', 'star'),
  spacing: number(0.2, 1000),
  edgeInset: number(0, 500),
  spiralShape: oneOf('auto', 'round', 'square'),
  spiralDirection: oneOf('outside-in', 'inside-out'),
});

/**
 * Read a saved or exported configuration: { config, heat, pattern, problems }, or null when it does not even say
 * which material and dispenser it is for. `defaults` holds the page's own heat and pattern defaults.
 */
export function readSettings(raw, registry, defaults) {
  const c = raw?.config;
  if (!isObject(c) || !Object.hasOwn(MATERIALS, c.material) || !['R75', 'P300'].includes(c.architecture)) return null;
  const problems = [];
  const fresh = fromRegistry(registry, c.material, c.architecture);
  const spec = { ...CONFIG_WORDS };
  for (const [key, value] of Object.entries(fresh)) if (typeof value === 'number') spec[key] = PARAMETER_RANGES[key] ? number(...PARAMETER_RANGES[key]) : FREE_NUMBER;
  const config = readFields(c, spec, fresh, 'config', problems);
  // An imported workpiece is only known by its file name and size; its mesh has to be loaded again.
  if (c.workpieceKind === 'imported') {
    const f = isObject(c.workpieceFile) ? c.workpieceFile : {};
    config.workpieceKind = 'imported';
    config.workpieceFile = Object.fromEntries(Object.entries(f).filter(([, v]) => typeof v === 'string' || Number.isFinite(v)).map(([k, v]) => [k, typeof v === 'string' ? plainText(v, 200) : v]));
  }
  const saved = raw.heat ?? raw.heatSource;
  const heat = readFields(saved, HEAT_FIELDS, defaults.heat, 'heatSource', problems);
  // Saved before v3.3, when everything was pressed with a glass plate: it stays that way, whatever new settings use.
  if (isObject(saved) && saved.plate === undefined) heat.plate = plateOf(saved);
  if (heat.holdTime === null) heat.holdTime = PRESS_DEFAULTS.holdTime;
  const pattern = readFields(raw.pattern, PATTERN_FIELDS, defaults.pattern, 'pattern', problems);
  return { config, heat, pattern, problems };
}

const COUNT = number(0, 1e9);
const METRIC_FIELDS = {
  depositedMl: COUNT,
  requiredMl: COUNT,
  volumeRatio: COUNT,
  coveredPercent: number(0, 100.01),
  squeezeOutMm: COUNT,
  voidCount: COUNT,
  voidAreaMm2: COUNT,
  cycle: COUNT,
};

/**
 * Bond line of a scenario saved before v3.2, which did not record it. The thermal estimate is
 * rise = power · (bond line ÷ k + contact) ÷ wetted area, so the bond line follows from the saved rise and
 * coverage; null when the rise says nothing (no power, nothing covered, an altered file).
 */
export function bondLineFromRise({ config, heat, metrics }) {
  const m = MATERIALS[config.material];
  const areaCm2 = (heat.shape === 'circle' ? (Math.PI * heat.width ** 2) / 4 : heat.width * heat.depth) / 100;
  const wet = (metrics.coveredPercent / 100) * areaCm2;
  if (!(heat.power > 0 && wet > 0 && metrics.rise > 0)) return null;
  const mm = (((metrics.rise / heat.power) * wet - m.contactResistance) * m.conductivity) / 10;
  return mm >= heat.gap * 0.995 ? mm : null;
}

/** Read one saved scenario: { scenario, problems }, `scenario` null when it cannot be used. */
export function readScenario(raw, registry, defaults, id) {
  const s = isObject(raw) ? readSettings(raw, registry, defaults) : null;
  if (!s) return { scenario: null, problems: ['缺少膠材或出膠架構'] };
  const problems = [...s.problems];
  if (s.config.mode === 'pattern') s.config.pathSettings = { shape: s.heat.shape, width: s.heat.width, depth: s.heat.depth, offsetX: s.heat.offsetX, offsetY: s.heat.offsetY, ...s.pattern };
  const m = raw.metrics;
  if (!isObject(m)) return { scenario: null, problems: [...problems, '缺少結果（metrics）'] };
  const metrics = {};
  for (const [key, rule] of Object.entries(METRIC_FIELDS)) {
    if (rule.ok(m[key])) metrics[key] = m[key];
    else problems.push(`metrics.${key} ${rule.needs}`);
  }
  // JSON has no Infinity: a rise with nothing covered was saved as null.
  metrics.rise = COUNT.ok(m.rise) ? m.rise : Infinity;
  metrics.pressTime = COUNT.ok(m.pressTime) ? m.pressTime : null;
  metrics.airMode = AIR_MODES.includes(m.airMode) ? m.airMode : null;
  metrics.airHeld = m.airHeld === true; // not recorded before v3.4
  if (problems.length) return { scenario: null, problems };
  metrics.gapMm = s.heat.gap;
  metrics.plate = plateOf(s.heat);
  // Before v3.3 the one overflow value was the farthest grid cell; which part of the edge stays inside is not known.
  metrics.squeezeOutMaxMm = COUNT.ok(m.squeezeOutMaxMm) ? m.squeezeOutMaxMm : null;
  if ([null, 'yield', 'time'].includes(m.stalled) && COUNT.ok(m.bondLineMm)) Object.assign(metrics, { bondLineMm: m.bondLineMm, stalled: m.stalled });
  else {
    const mm = bondLineFromRise({ ...s, metrics });
    const timedOut = s.heat.holdTime > 0 && metrics.pressTime >= s.heat.holdTime * 0.999;
    if (mm === null) Object.assign(metrics, { bondLineMm: null, stalled: 'unknown' });
    else if (mm <= s.heat.gap * 1.005) Object.assign(metrics, { bondLineMm: s.heat.gap, stalled: null });
    else Object.assign(metrics, { bondLineMm: mm, stalled: timedOut ? 'time' : 'yield' });
  }
  const at = typeof raw.savedAt === 'string' && Number.isFinite(Date.parse(raw.savedAt)) ? new Date(raw.savedAt) : new Date();
  return {
    scenario: { id, name: plainText(raw.name).trim() || '未命名情境', savedAt: at.toISOString(), config: s.config, heat: s.heat, pattern: s.pattern, metrics, source: plainText(raw.source) },
    problems,
  };
}

// ───────── small preferences kept in the browser: a bad field silently takes its default ─────────
export const GOAL_FIELDS = Object.freeze({
  coverage: number(50, 100),
  overflow: number(0, 50),
  rise: number(0, 1000, { orNull: true, above: true }),
  pressTime: number(0, 86400, { orNull: true, above: true }),
});
export const readGoals = (raw) => readFields(raw, GOAL_FIELDS, GOAL_DEFAULTS, 'goals', []);
/**
 * The dose and gap tolerances, null for automatic. Before v3.3 the tolerance check and the optimiser kept a dose
 * tolerance each, 10 % unless changed; now they share this one, so a value someone set in either place carries over
 * (`optimizer`: the saved optimiser settings) and an untouched 10 % becomes automatic.
 */
export const TOLERANCE_VERSION = 2;
export function readTolerance(raw, optimizer = null) {
  const share = number(0, 0.4);
  const saved = isObject(raw) ? raw : {};
  const dose = saved.version === TOLERANCE_VERSION ? saved.dose : ([saved.dose, optimizer?.tolerance].find((v) => share.ok(v) && v !== 0.1) ?? null);
  return readFields({ ...saved, dose }, { dose: number(0, 0.4, { orNull: true }), gap: number(0, 5, { orNull: true }) }, TOLERANCE_DEFAULTS, 'tolerance', []);
}
export const readDose = (raw, defaults) => readFields(raw, { value: number(0, 1e6), unit: oneOf('factor', 'ml', 'g'), knob: oneOf('drive', 'motion'), pointKnob: oneOf('drive', 'motion'), auto: { ok: (v) => typeof v === 'boolean', needs: '需為 true 或 false' } }, defaults, 'dose', []);
export const readSpeed = (raw) => readFields(raw, { ratio: number(0.25, 6), runs: number(0, 1e9) }, { ratio: 1, runs: 0 }, 'speed', []);
export function readOptimizer(raw) {
  const fields = {
    tolerance: number(0, 0.4, { orNull: true }),
    objective: oneOf(...OBJECTIVES),
    knob: oneOf('drive', 'motion'),
    nozzle: oneOf('auto', 'fixed', 'match'),
    standoff: oneOf('raise', 'fixed'),
    cycleLimit: number(0, 600, { orNull: true, above: true }),
    level: oneOf(...SEARCH_LEVELS.map((l) => l.level)),
  };
  const out = readFields(raw, fields, OPTIMIZE_DEFAULTS, 'optimizer', []);
  const [lo, hi] = Array.isArray(raw?.dose) ? raw.dose : [];
  const dose = number(0, 10, { above: true });
  out.dose = dose.ok(lo) && dose.ok(hi) ? [lo, hi] : [...OPTIMIZE_DEFAULTS.dose];
  const bound = number(0, 1e6, { orNull: true });
  out.vars = {};
  for (const [key, d] of Object.entries(VARS_DEFAULT)) {
    const v = raw?.vars?.[key];
    if (!isObject(v)) continue;
    const one = { ...d };
    if (typeof v.search === 'boolean') one.search = v.search;
    if ('min' in d) for (const side of ['min', 'max']) if (bound.ok(v[side])) one[side] = v[side];
    if (d.options && Array.isArray(v.options)) {
      const options = SEARCH_PATTERNS.filter((t) => v.options.includes(t));
      if (options.length) one.options = options;
    }
    out.vars[key] = one;
  }
  return out;
}
