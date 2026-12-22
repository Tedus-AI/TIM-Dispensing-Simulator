// What makes a result good enough (v3.2): one judge for the optimiser, the tolerance check, the scenarios and
// the results card, so the same numbers get the same verdict everywhere.
//
// Always required: the plate reaches the spacer (the bond line is the assembly gap), coverage at or above the
// target, overflow within the limit. Optional (null = no limit): the TIM temperature rise, and the time the
// press needs to reach the spacer. A plate that stops above the spacer — the yield stress carries the force, or
// the hold time runs out — can cover the source without overflow and still run hot, so it never passes.

export const GOAL_DEFAULTS = Object.freeze({ coverage: 95, overflow: 3, rise: null, pressTime: null });

/** An optional limit that is set. */
export const limited = (v) => Number.isFinite(v) && v > 0;
/** Whether the plate reached the spacer. Only a recorded null counts: a missing or unknown record does not. */
export const seated = (m) => m.stalled === null;

// Misses are weighed on one scale: 5 % coverage short counts like 1 mm too much overflow, and like 20 % over a
// ratio limit (bond line, rise, press time), which spans decades and is therefore taken as a logarithm.
const ratioMiss = (value, limit) => (value > limit && limit > 0 ? Math.min(50, 5 * Math.log(value / limit)) : 0);

/**
 * One result against the goals. `short` (coverage points), `over` (mm), `thick` (mm of bond line above the
 * gap), `hot` (°C) and `slow` (s) say by how much each goal is missed, 0 when it is met. `seated` is false when
 * the plate stopped above the spacer or when that was not recorded (`unknown`).
 */
export function judge(m, goals = GOAL_DEFAULTS) {
  const short = Math.max(0, goals.coverage - m.coveredPercent);
  const over = Math.max(0, m.squeezeOutMm - goals.overflow);
  const onSpacer = seated(m);
  const unknown = !onSpacer && m.stalled !== 'yield' && m.stalled !== 'time';
  const thick = onSpacer || !(m.bondLineMm > m.gapMm) ? 0 : m.bondLineMm - m.gapMm;
  const hot = limited(goals.rise) ? Math.max(0, m.rise - goals.rise) : 0;
  const slow = limited(goals.pressTime) ? Math.max(0, m.pressTime - goals.pressTime) : 0;
  return {
    pass: short <= 1e-9 && over <= 1e-9 && onSpacer && hot <= 1e-9 && slow <= 1e-9,
    short,
    over,
    seated: onSpacer,
    unknown,
    thick,
    hot,
    slow,
    deficit: short / 5 + over + (thick > 0 ? ratioMiss(m.bondLineMm, m.gapMm) : 0) + (hot > 0 ? ratioMiss(m.rise, goals.rise) : 0) + (slow > 0 ? ratioMiss(m.pressTime, goals.pressTime) : 0),
  };
}

/**
 * Whether `next` asks for more than `prev` in any goal. A result found under `prev` stays inside its limits when
 * the goals are the same or looser; a tighter one needs a new look at the dose.
 */
export function tighter(next, prev) {
  const limit = (v) => (limited(v) ? v : Infinity);
  return next.coverage > prev.coverage + 1e-9 || next.overflow < prev.overflow - 1e-9 || limit(next.rise) < limit(prev.rise) || limit(next.pressTime) < limit(prev.pressTime);
}

/** Whether two sets of goals ask for the same (an unset limit equals a limit of zero or null). */
export const sameGoals = (a, b) => !tighter(a, b) && !tighter(b, a);

// The dose window of a path has two sides. Too little glue: not covered, or hot because it is not covered. Too
// much: it overflows, or the thick pool keeps the plate off the spacer (yield stress, hold time) or takes too
// long to squeeze out. While the plate is off the spacer the rise says nothing about coverage, so it is left to
// the upper side.
/** The goals a result misses for lack of glue. */
export function missedLow(m, goals) {
  const miss = [];
  if (!(m.coveredPercent >= goals.coverage)) miss.push('coverage');
  if (limited(goals.rise) && seated(m) && !(m.rise <= goals.rise)) miss.push('rise');
  return miss;
}
/** The goals a result misses for too much glue. */
export function missedHigh(m, goals) {
  const miss = [];
  if (!(m.squeezeOutMm <= goals.overflow)) miss.push('overflow');
  if (!seated(m)) miss.push('seat');
  if (limited(goals.pressTime) && !(m.pressTime <= goals.pressTime)) miss.push('pressTime');
  return miss;
}
