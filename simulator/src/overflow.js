/*
 * How far glue ends up beyond the heat source's edge (v3.3).
 *
 * The reach is read along the whole outline of the heat source: at points along its sides (outward normal) and,
 * at the corners of a rectangle, along rays that fan out. Two values describe it:
 *  - within 95 %: 95 % of the glue's outer edge stays within this distance. Goals are judged by it. One cell of the
 *    grid more or less at a single spot hardly moves it.
 *  - farthest: the longest reach anywhere along the outline.
 * Before v3.3 the only value was the centre of the farthest cell, which moved in steps of a cell.
 *
 * What is pressed decides the shape of the glue outside:
 *  - 'glass': a transparent test plate larger than everything. The film goes on at the thickness of the gap, and
 *    its edge is the contour of half-filled cells, interpolated between cell centres.
 *  - 'part': the plate is the component, as large as the heat source. Glue that leaves its edge is not pressed any
 *    more and piles up against the component's side as a fillet: a quarter circle of the same volume, or, for too
 *    little glue to rise above the film, a quarter ellipse as high as the film. Not included: how the fillet
 *    slows what follows, parts and board edges it may meet, slump and sagging.
 */

/** What presses the glue. A record without the field comes from before v3.3 and means 'glass'. */
export const PLATES = Object.freeze(['part', 'glass']);
export const plateOf = (heat) => (heat?.plate === 'part' ? 'part' : 'glass');
export const WITHIN = 0.95; // share of the glue's outer edge inside the judged overflow

const EDGE_STEP = 0.25; // mm between the points along the outline, at most
const CORNER_RAYS = 12; // rays per corner of a rectangle
const SPREAD = 2; // mm of edge over which squeezed-out glue evens out into the fillet

/**
 * Points along the heat source's outline, counter-clockwise: position (mm), outward normal, the length `ds` a point
 * stands for (0 on a corner ray) and the angle `turn` it stands for (0 on a side).
 */
export function sourceEdge({ shape, width, depth, offsetX = 0, offsetY = 0 }) {
  const points = [];
  if (shape === 'circle') {
    const r = width / 2;
    const n = Math.min(2000, Math.max(48, Math.ceil((2 * Math.PI * r) / EDGE_STEP)));
    for (let k = 0; k < n; k++) {
      const a = ((k + 0.5) * 2 * Math.PI) / n;
      points.push({ x: offsetX + r * Math.cos(a), y: offsetY + r * Math.sin(a), nx: Math.cos(a), ny: Math.sin(a), ds: (2 * Math.PI * r) / n, turn: 0 });
    }
    return { shape, width, depth: width, offsetX, offsetY, points, sides: [n] };
  }
  const w = width / 2;
  const d = depth / 2;
  const sides = [];
  // Start corner, direction along the side, outward normal, length.
  for (const [x0, y0, tx, ty, nx, ny, length] of [
    [-w, -d, 1, 0, 0, -1, width],
    [w, -d, 0, 1, 1, 0, depth],
    [w, d, -1, 0, 0, 1, width],
    [-w, d, 0, -1, -1, 0, depth],
  ]) {
    const n = Math.min(2000, Math.max(12, Math.ceil(length / EDGE_STEP)));
    sides.push(n);
    for (let k = 0; k < n; k++) {
      const s = ((k + 0.5) * length) / n;
      points.push({ x: offsetX + x0 + tx * s, y: offsetY + y0 + ty * s, nx, ny, ds: length / n, turn: 0 });
    }
    const start = Math.atan2(ny, nx);
    for (let k = 0; k < CORNER_RAYS; k++) {
      const a = start + ((k + 0.5) * Math.PI) / 2 / CORNER_RAYS;
      points.push({ x: offsetX + x0 + tx * length, y: offsetY + y0 + ty * length, nx: Math.cos(a), ny: Math.sin(a), ds: 0, turn: Math.PI / 2 / CORNER_RAYS });
    }
  }
  return { shape, width, depth, offsetX, offsetY, points, sides };
}

/** Index of the outline point on a side that is nearest to (x, y). */
export function nearestEdge(edge, x, y) {
  const px = x - edge.offsetX;
  const py = y - edge.offsetY;
  if (edge.shape === 'circle') {
    const n = edge.points.length;
    const turn = Math.atan2(py, px) / (2 * Math.PI);
    return Math.min(n - 1, Math.floor((turn - Math.floor(turn)) * n));
  }
  const w = edge.width / 2;
  const d = edge.depth / 2;
  const alongX = Math.abs(py) - d >= Math.abs(px) - w; // the top or the bottom side is the one it passed
  const side = alongX ? (py < 0 ? 0 : 2) : px > 0 ? 1 : 3;
  const s = [px + w, py + d, w - px, d - py][side] / (alongX ? edge.width : edge.depth);
  let first = 0;
  for (let k = 0; k < side; k++) first += edge.sides[k] + CORNER_RAYS;
  return first + Math.min(edge.sides[side] - 1, Math.max(0, Math.floor(s * edge.sides[side])));
}

/** Outward size (mm) of a fillet holding `area` mm² of glue per mm of edge, against a film `gap` mm thick. */
export function filletReach(area, gap) {
  if (!(area > 0)) return 0;
  const r = 2 * Math.sqrt(area / Math.PI);
  return r >= gap ? r : (4 * area) / (Math.PI * gap);
}
/** Height (mm) of that fillet on the component's side, from the workpiece face. */
export const filletHeight = (reach, gap) => (reach > 0 ? Math.max(reach, gap) : 0);

/**
 * Reach of the fillet at every outline point from the glue (mm³) that left the plate at each of them. The glue is
 * evened out along the edge over about 2 mm (at least three grid cells): it comes out of the grid cell by cell. A
 * corner ray takes a value between the ends of its two sides.
 */
export function filletAlong(edge, volumes, gap, cellSize) {
  const { points } = edge;
  const on = [];
  points.forEach((p, k) => p.ds > 0 && on.push(k));
  const m = on.length;
  const length = on.reduce((s, k) => s + points[k].ds, 0);
  const half = Math.max(1, Math.round(Math.max(3 * cellSize, Math.min(SPREAD, length / 24)) / 2 / (length / m)));
  // Two running means one after the other: a triangular weight, twice the half width.
  let v = Float64Array.from(on, (k) => volumes[k] / points[k].ds);
  for (let pass = 0; pass < 2; pass++) {
    const out = new Float64Array(m);
    const w = Math.min(half, Math.floor((m - 1) / 2));
    let sum = 0;
    for (let j = -w; j <= w; j++) sum += v[(j + m) % m];
    for (let k = 0; k < m; k++) {
      out[k] = Math.max(0, sum) / (2 * w + 1);
      sum += v[(k + w + 1) % m] - v[(k - w + m) % m];
    }
    v = out;
  }
  const reach = new Float32Array(points.length);
  on.forEach((k, j) => (reach[k] = filletReach(v[j], gap)));
  for (let k = 0; k < points.length; k++) {
    if (points[k].ds > 0) continue;
    const a = reach[k - 1]; // the last point of the side before the corner
    const b = reach[(k + CORNER_RAYS) % points.length];
    for (let j = 0; j < CORNER_RAYS; j++) reach[k + j] = a + ((b - a) * (j + 0.5)) / CORNER_RAYS;
    k += CORNER_RAYS - 1;
  }
  return reach;
}

/**
 * Reach at every outline point of the area where `fill` (0–1 per cell) is at least one half, interpolated between
 * cell centres: the farthest crossing on each ray.
 */
export function contourAlong(edge, grid, fill) {
  const { originX, originY, cellSize, cols, rows } = grid;
  const at = (ix, iy) => (ix < 0 || iy < 0 || ix >= cols || iy >= rows ? 0 : fill[iy * cols + ix]);
  const value = (x, y) => {
    const u = (x - originX) / cellSize - 0.5;
    const v = (y - originY) / cellSize - 0.5;
    const ix = Math.floor(u);
    const iy = Math.floor(v);
    const fx = u - ix;
    const fy = v - iy;
    return (at(ix, iy) * (1 - fx) + at(ix + 1, iy) * fx) * (1 - fy) + (at(ix, iy + 1) * (1 - fx) + at(ix + 1, iy + 1) * fx) * fy;
  };
  // The farthest half-filled cell bounds every ray.
  let far = 0;
  for (let i = 0; i < cols * rows; i++)
    if (fill[i] >= 0.5) far = Math.max(far, distanceOut(edge, originX + ((i % cols) + 0.5) * cellSize, originY + (Math.floor(i / cols) + 0.5) * cellSize));
  const reach = new Float32Array(edge.points.length);
  if (!(far > 0)) far = cellSize; // the film may still end within a cell of the edge
  const step = cellSize / 4;
  const n = Math.ceil((far + cellSize) / step);
  edge.points.forEach((p, k) => {
    let outer = 0;
    for (let j = n; j >= 0; j--) {
      const v = value(p.x + p.nx * j * step, p.y + p.ny * j * step);
      if (v >= 0.5) {
        reach[k] = j === n ? j * step : (j + (v - 0.5) / Math.max(v - outer, 1e-9)) * step;
        return;
      }
      outer = v;
    }
  });
  return reach;
}

/** Distance (mm) of a point from the heat source, 0 inside it. */
export function distanceOut(edge, x, y) {
  const px = x - edge.offsetX;
  const py = y - edge.offsetY;
  if (edge.shape === 'circle') return Math.max(0, Math.hypot(px, py) - edge.width / 2);
  return Math.hypot(Math.max(0, Math.abs(px) - edge.width / 2), Math.max(0, Math.abs(py) - edge.depth / 2));
}

/**
 * The two overflow values of a reach along the outline: `within`, inside which `share` of the glue's outer edge
 * stays, and `farthest`. A point on a side counts with its length, a corner ray with the arc it draws at its own
 * reach, so an empty corner counts for nothing and a full one like the edge it adds.
 */
export function overflowOf(edge, reach, share = WITHIN) {
  let farthest = 0;
  let total = 0;
  const rows = edge.points.map((p, k) => {
    const r = reach[k];
    const w = p.ds + p.turn * r;
    farthest = Math.max(farthest, r);
    total += w;
    return [r, w];
  });
  rows.sort((a, b) => a[0] - b[0]);
  // Each point stands for the middle of its own share; between two of them the value is interpolated.
  let sum = 0;
  let prev = null;
  for (const [r, w] of rows) {
    const mid = (sum + w / 2) / total;
    if (mid >= share) return { within: prev ? prev.r + ((r - prev.r) * (share - prev.mid)) / Math.max(mid - prev.mid, 1e-12) : r, farthest };
    prev = { r, mid };
    sum += w;
  }
  return { within: farthest, farthest };
}
