// The one state object of the page and the defaults it starts from.
import registry from '../../../data/engineering_defaults_v0.3.json';
import { NEW_PLATE, PRESS_DEFAULTS } from '../compression.js';
import { SEARCH_PATTERNS } from '../optimize.js';
import { parameterValue } from '../parameters.js';
import { readDose, readGoals, readOptimizer, readSpeed, readTolerance } from '../settings-check.js';
import { readJson } from './storage.js';

// Per-material/architecture parameters; everything else carries over when switching scenario.
export const PROFILE_KEYS = ['pressure', 'rpm', 'efficiency', 'delay', 'tauOn', 'tauOff', 'fill', 'residual', 'referenceRate', 'pressureExponent', 'viscosity', 'flowIndex', 'hoseId', 'hoseLength', 'reverseRpm', 'reverseDuration', 'density', 'activationEnergy'];
export const DEFAULT_HEAT = () => ({
  shape: 'rectangle',
  width: 30,
  depth: 30,
  offsetX: 0,
  offsetY: 0,
  gap: parameterValue(registry, 'assembly.gap'),
  cellSize: 0.5,
  power: parameterValue(registry, 'thermal.power'),
  ...PRESS_DEFAULTS,
  plate: NEW_PLATE,
  viscosity: null, // null = the paste's own power law, as in its nozzle flow (see squeezeRheology)
  flowIndex: null,
  yieldStress: null,
});
// Heat-panel keys that only affect the squeeze estimate (no dispensing re-run).
export const PRESS_KEYS = ['gap', 'cellSize', 'power', 'airMode', 'plate', 'pressKgf', 'pressSpeed', 'settleTime', 'holdTime', 'viscosity', 'flowIndex', 'yieldStress'];
export const AIR_MODE_NAMES = { compressible: '可壓縮氣泡', rigid: '剛性牆（v1.0）', vent: '全部排出' };
export const AIR_MODE_SHORT = { compressible: '可壓縮', rigid: '剛性牆', vent: '全排出' };
export const DEFAULT_PATTERN = () => ({ pattern: 'n', spacing: 5, edgeInset: 2, spiralShape: 'auto', spiralDirection: 'outside-in' });
// Dose target (× requirement, mL or g) and how it is reached: 'drive' = pressure / pump speed first, 'motion' =
// travel speed (gate time for a dot). Lines and patterns default to the drive, a dot to its gate time.
const DOSE_DEFAULTS = Object.freeze({ value: 1.2, unit: 'factor', knob: 'drive', pointKnob: 'motion' });
// v1.8: the nozzle default became 'auto' and travel speed a free per-geometry choice (no extra squeeze);
// optimiser settings saved by earlier versions take the new defaults for these two.
// v3.3: the N and the outline joined the path types that can be searched; a list that had every type ticked stays
// complete. The dose tolerance moved to the one shared with the tolerance check (S.tol).
const TYPES_BEFORE_19 = ['serpentine', 'spiral', 'star', 'point', 'line'];
function migrateOptOptions(saved) {
  const o = { ...(saved || {}) };
  if (!(o.version >= 18)) {
    delete o.nozzle;
    if (o.vars) o.vars = Object.fromEntries(Object.entries(o.vars).filter(([k]) => k !== 'speed'));
  }
  if (!(o.version >= 19) && TYPES_BEFORE_19.every((t) => o.vars?.pattern?.options?.includes?.(t))) o.vars = { ...o.vars, pattern: { ...o.vars.pattern, options: [...SEARCH_PATTERNS] } };
  return { ...readOptimizer(o), tolerance: null, version: 19 };
}
export const S = {
  config: null,
  run: null,
  frame: null,
  time: 0,
  playing: false,
  clock: null,
  tab: 'part',
  chartType: 'q',
  chart: null,
  pressureUnit: 'psi',
  heat: DEFAULT_HEAT(),
  pattern: DEFAULT_PATTERN(),
  overrides: new Map(),
  baseline: null,
  press: null,
  pressBaseline: null,
  pressAnim: null,
  dose: readDose(readJson('tim-dose'), DOSE_DEFAULTS),
  busy: false,
  goals: readGoals(readJson('tim-goals')),
  scenarios: [],
  scenariosUnread: [], // saved scenarios this version cannot read: not listed, but kept in the browser as they are
  scenariosSaved: true, // false: the browser refused to keep the list, it only lives in this tab
  optimize: null,
  optOptions: migrateOptOptions(readJson('tim-opt')),
  optCal: null,
  optSpeed: readSpeed(readJson('tim-opt-speed')),
  // Production tolerances (dose ± fraction, gap ± mm; null = automatic), shared by the tolerance check and the
  // optimiser (v3.3), and the last result of the check.
  tol: readTolerance(readJson('tim-tol'), readJson('tim-opt')),
  tolCheck: null,
  // Undo / redo: snapshots of { config, heat, pattern } as JSON, `at` the current one.
  history: { list: [], at: -1 },
};
