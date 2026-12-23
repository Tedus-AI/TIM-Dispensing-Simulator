// Worst-case check across the two tolerances that move a TIM joint in production (v3.0): the dispensed dose
// (drift of the dispenser, ± fraction) and the assembly gap (spacer, boss and flatness stack-up, ± mm).
// The material needed is area × gap, so they act together:
//  - least coverage and highest thermal resistance: less glue into the widest gap;
//  - most squeeze-out: more glue into the narrowest gap.
// A drifting dispenser changes its flow at the same path and timing, so every deposit cell scales alike.
import { judge } from './goals.js';

// null = automatic: the dispenser's usual drift, and 10 % of the gap.
export const TOLERANCE_DEFAULTS = Object.freeze({ dose: null, gap: null });
export const MIN_GAP = 0.02; // mm, the squeeze estimate's lower limit

/**
 * Usual drift of the dispensed volume by dispenser (v3.3): time-pressure ±10 % (it follows the paste's viscosity,
 * i.e. temperature and age, and the syringe's fill level), a progressive-cavity pump ±3 % (it meters by its
 * geometry). Engineering assumptions, not measured on this equipment.
 */
export const DOSE_TOLERANCE = Object.freeze({ R75: 0.1, P300: 0.03 });
export const doseToleranceOf = (architecture) => DOSE_TOLERANCE[architecture] ?? DOSE_TOLERANCE.R75;

/** Gap tolerance used when none is set: 10 % of the gap, to 0.01 mm. */
export const defaultGapTolerance = (gap) => Math.max(0.01, Math.round(gap * 10) / 100);

/** The three cases of a check: nominal, lean (−dose, +gap) and rich (+dose, −gap). */
export function toleranceCases(gap, { dose: doseTol = null, gap: gapTol = null, architecture } = {}) {
  const dose = doseTol ?? doseToleranceOf(architecture);
  const dg = gapTol ?? defaultGapTolerance(gap);
  return [
    { id: 'nominal', label: '標稱', dose: 1, gap },
    { id: 'lean', label: '膠少・間隙大', dose: 1 - dose, gap: gap + dg },
    { id: 'rich', label: '膠多・間隙小', dose: 1 + dose, gap: Math.max(MIN_GAP, gap - dg) },
  ];
}

/** A run with every deposit scaled by `factor` (the slim form the squeeze needs). */
export function scaledRun(run, factor) {
  return {
    config: run.config,
    summary: { deposits: Array.from(run.summary.deposits, (v) => v * factor) },
    path: run.path,
    pathLength: run.pathLength,
    gridStart: run.gridStart,
    cellLength: run.cellLength,
    maxHeight: run.maxHeight,
  };
}

/** One case's result against the goals. */
export function toleranceRow(c, squeeze, goals) {
  const s = squeeze.summary;
  return judgeRow(
    {
      ...c,
      depositedMl: s.depositedMl,
      volumeRatio: s.volumeRatio,
      coveredPercent: s.coveredPercent,
      squeezeOutMm: s.squeezeOutMm,
      squeezeOutMaxMm: s.squeezeOutMaxMm,
      voidCount: s.voidCount,
      voidAreaMm2: s.voidAreaMm2,
      bondLineMm: s.thermal.bondLineMm,
      gapMm: c.gap,
      stalled: s.press ? s.press.stalled : 'unknown',
      pressTime: s.press?.pressTime ?? null,
      airHeld: s.press?.airHeld === true,
      resistance: s.thermal.resistance,
      rise: s.thermal.rise,
    },
    goals,
  );
}
const judgeRow = (r, goals) => ({ ...r, ...judge(r, goals) });

/** The same three squeezes against other goals (v3.2): what was computed does not depend on the goals. */
export const judgeTolerance = (rows, goals) => rows.map((r) => judgeRow(r, goals));

/** Worst values over the rows and whether every case passes. */
export function toleranceVerdict(rows) {
  const off = rows.filter((r) => !r.seated);
  return {
    pass: rows.every((r) => r.pass),
    coverage: Math.min(...rows.map((r) => r.coveredPercent)),
    overflow: Math.max(...rows.map((r) => r.squeezeOutMm)),
    farthest: Math.max(...rows.map((r) => r.squeezeOutMaxMm ?? r.squeezeOutMm)),
    rise: Math.max(...rows.map((r) => r.rise)),
    pressTime: Math.max(...rows.map((r) => r.pressTime ?? 0)),
    resistance: Math.max(...rows.map((r) => r.resistance)),
    // Worst miss of each goal over the cases, in the form judge() gives.
    short: Math.max(...rows.map((r) => r.short)),
    over: Math.max(...rows.map((r) => r.over)),
    hot: Math.max(...rows.map((r) => r.hot)),
    slow: Math.max(...rows.map((r) => r.slow)),
    seated: !off.length,
    unknown: off.length > 0 && off.every((r) => r.unknown),
    offSpacer: off.map((r) => r.label),
  };
}
