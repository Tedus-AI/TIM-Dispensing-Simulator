// Starting settings per paste: the gap, nozzle, height, speed and dose that go together. A thin grease layer needs
// a tenth of the material of a gap filler, so changing only the paste leaves many times too much of it.
import { fromRegistry } from './engine.js';
import { tuneDose } from './tuning.js';

/** Dose every recipe aims at, × requirement (heat source area × gap). */
export const RECIPE_DOSE = 1.3;
/** Assembly gap per paste, mm. Tgrease: value given by the user (2026-12). */
export const RECIPE_GAP = Object.freeze({ putty: 0.5, grease: 0.05 });
/** Below this gap a grease bead is laid through a fine needle; a 1/8" nozzle cannot be turned down far enough. */
const THIN_GAP = 0.2;
/** Path every recipe starts from: a spiral whose turns merge, leaving no closed air pocket in the middle. */
export const RECIPE_PATTERN = Object.freeze({ pattern: 'spiral', spacing: 4, edgeInset: 2, spiralShape: 'auto', spiralDirection: 'outside-in' });

/**
 * Nozzle bore, height and travel speed for a paste at a gap. The slow travel on the R75 keeps the pressure
 * build-up short against the run, so the head of a thin bead is not starved.
 */
export function recipeProcess(material, architecture, gap = RECIPE_GAP[material]) {
  const thin = gap < THIN_GAP;
  if (material === 'grease' && thin) return { diameter: 1.07, standoff: 1, speed: architecture === 'P300' ? 100 : 15 };
  return { diameter: 3.175, standoff: thin ? 1 : 2, speed: 100 };
}
// Drives that give RECIPE_DOSE on the default 30 × 30 mm heat source with the default path (tests/recipes-v34).
const START_DRIVE = { putty_R75: { pressure: 61.7 }, putty_P300: { rpm: 26.84 }, grease_R75: { pressure: 62.7 }, grease_P300: { rpm: 10 } };

/** The settings the page opens with, and what "restore defaults" goes back to. */
export function recipeConfig(registry, material, architecture) {
  return { ...fromRegistry(registry, material, architecture), mode: 'pattern', ...recipeProcess(material, architecture), ...START_DRIVE[`${material}_${architecture}`] };
}

const areaOf = (h) => (h.shape === 'circle' ? (Math.PI * h.width ** 2) / 4 : h.width * h.depth);
/** Material the gap under the heat source holds, mL. */
export const requirementMl = (h) => (areaOf(h) * h.gap) / 1000;

/**
 * The whole recipe of a paste on the current heat source and path: gap (unless the mechanism sets it), nozzle,
 * height, speed, and the drive that lays RECIPE_DOSE × the requirement. `config` must already hold the paste's own
 * parameters (calibrated values stay). Returns { config, heat, reached, fallback }.
 */
export function applyRecipe(config, heat, { keepGap = false, knob = 'drive' } = {}) {
  const next = { ...heat, gap: keepGap ? heat.gap : RECIPE_GAP[config.material] };
  const process = recipeProcess(config.material, config.architecture, next.gap);
  if (config.mode === 'point') delete process.speed;
  const tuned = tuneDose({ ...config, ...process }, requirementMl(next) * RECIPE_DOSE, config.mode === 'point' ? 'motion' : knob);
  return { config: tuned.config, heat: next, run: tuned.run, reached: tuned.reached, fallback: tuned.fallback };
}

/**
 * Re-tune a changed path (or dispenser) so that it lays the same amount. `keep.ml` is the dose to hold, `keep.speed`
 * the travel speed the user chose when an earlier re-tune had to leave it because the drive was at its limit; the
 * search starts from there, so going back to the first pattern gives the first settings back.
 */
export function keepDose(config, keep, knob = 'drive') {
  const start = keep.speed && config.mode !== 'point' ? { ...config, speed: keep.speed } : config;
  const t = tuneDose(start, keep.ml, knob);
  return { ...t, keep: { ml: keep.ml, speed: t.key === 'speed' && t.fallback ? start.speed : null } };
}

/** Whether saved settings are the untouched defaults of the versions before 3.4 (an N at the reference pressure). */
export function isOldDefault(saved, registry) {
  const c = saved?.config;
  const h = saved?.heat;
  const p = saved?.pattern;
  if (!c || !h || !p || !(p.pattern === 'n' && p.edgeInset === 2 && c.mode === 'pattern')) return false;
  if (!(h.shape === 'rectangle' && h.width === 30 && h.depth === 30 && h.gap === 0.5 && h.offsetX === 0 && h.offsetY === 0)) return false;
  if (c.material !== 'putty' || !['R75', 'P300'].includes(c.architecture)) return false;
  const fresh = fromRegistry(registry, c.material, c.architecture);
  return Object.entries(fresh).every(([k, v]) => typeof v !== 'number' || c[k] === undefined || Math.abs(c[k] - v) < 1e-9 || k === 'shutoffDistance');
}
