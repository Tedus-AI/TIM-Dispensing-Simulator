// Time-series chart drawn as SVG in the pixels of its container (redrawn when that changes size).
const L = 58;
const R = 10;
const T = 6;
const B = 22;

export const CHARTS = {
  q: { label: '出口流量', unit: 'mL/s', key: 'q', digits: 3 },
  output: { label: '累積膠量', unit: 'mL', key: 'output', digits: 3 },
  speed: { label: '移動速度', unit: 'mm/s', key: 'speed', digits: 0 },
  z: { label: '針嘴高度', unit: 'mm', key: 'z', digits: 1 },
};

function niceMax(v) {
  if (!(v > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

export function drawChart(svg, run, type, time, baseline) {
  const W = Math.max(200, svg.clientWidth || 1000);
  const H = Math.max(60, svg.clientHeight || 110);
  const spec = CHARTS[type];
  const frames = run.frames;
  const values = frames.map((f) => f[spec.key]);
  const extra = type === 'q' ? [run.Q] : [];
  const baseValues = baseline?.frames?.map((f) => f[spec.key]) || [];
  const max = niceMax(Math.max(1e-6, ...values, ...extra, ...baseValues) * 1.05);
  const min = type === 'z' ? Math.max(0, Math.min(...values) - 1) : 0;
  const duration = Math.max(run.duration, baseline?.duration || 0);
  const x = (t) => L + (t / duration) * (W - L - R);
  const y = (v) => H - B - ((v - min) / (max - min)) * (H - B - T);
  const stride = Math.max(1, Math.floor(frames.length / 900));
  const line = (fs) =>
    fs
      .filter((_, i) => i % stride === 0 || i === fs.length - 1)
      .map((f, i) => `${i ? 'L' : 'M'}${x(f.t).toFixed(1)},${y(f[spec.key]).toFixed(1)}`)
      .join('');
  const path = line(frames);
  const digits = spec.digits === 0 ? 0 : max < 0.1 ? 3 : max < 1 ? 2 : 1;
  const tick = (v, dy) => `<text class="tick" x="${L - 8}" y="${y(v) + dy}" text-anchor="end">${v.toFixed(digits)}</text>`;
  const axis =
    `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(max)}" y2="${y(max)}"/><line class="grid base" x1="${L}" x2="${W - R}" y1="${y(min)}" y2="${y(min)}"/>` +
    tick(max, 10) +
    tick(min, 1) +
    (H - T - B > 44 ? `<text class="tick" x="${L - 8}" y="${(y(max) + y(min)) / 2 + 5}" text-anchor="end">${spec.unit}</text>` : '');
  const ticks = [];
  const stepT = niceMax(duration / Math.max(2, Math.min(8, Math.floor((W - L) / 90))));
  for (let t = 0; t <= duration + 1e-9; t += stepT) ticks.push(`<text class="tick" x="${x(t)}" y="${H - 6}" text-anchor="${x(t) > W - R - 20 ? 'end' : t ? 'middle' : 'start'}">${+t.toFixed(2)} s</text>`);
  const e = run.ending;
  const gateX = x(e.commandOff);
  const labelLeft = gateX > W - 110;
  const markers = [
    ['off', e.commandOff, '關膠'],
    ['arrive', e.movementEnd, '到位'],
    ['lift', e.liftStart, '抬針'],
    ['exit', e.motionEnd, '退離完成'],
  ]
    .filter(([, t]) => Number.isFinite(t))
    .map(([k, t, label]) => `<line class="marker ${k}" x1="${x(t)}" x2="${x(t)}" y1="${T}" y2="${H - B}"><title>${label} ${t.toFixed(3)} s</title></line>`)
    .join('');
  // After the motion ends the run only integrates the decaying tail flow (20 time constants) so the volume
  // ledger closes; the machine is not waiting there.
  const tail =
    duration - e.motionEnd > 0.05 && e.motionEnd < run.duration
      ? `<rect class="tail" x="${x(e.motionEnd)}" y="${T}" width="${x(run.duration) - x(e.motionEnd)}" height="${H - B - T}"><title>動作已完成；之後只結算尾膠（離面出膠），不是機台等待時間</title></rect>`
      : '';
  const command = type === 'q' ? `<path class="command" d="M${L},${y(run.Q)} H${x(e.commandOff)} V${y(0)} H${W - R}"><title>指令穩態流量</title></path>` : '';
  const base = baseline ? `<path class="baseline" d="${line(baseline.frames)}"><title>基準</title></path>` : '';
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.innerHTML =
    axis +
    tail +
    ticks.join('') +
    base +
    `<path class="area" d="${path} L${x(frames.at(-1).t)},${y(min)} L${L},${y(min)} Z"/><path class="series" d="${path}"/>` +
    command +
    markers +
    `<text class="gate-label" x="${gateX + (labelLeft ? -6 : 6)}" y="${T + 13}" text-anchor="${labelLeft ? 'end' : 'start'}">關膠 ${e.commandOff.toFixed(2)} s</text>` +
    `<line class="hover" id="chart-hover" x1="${L}" x2="${L}" y1="${T}" y2="${H - B}" style="display:none"/>` +
    `<line class="cursor" id="chart-cursor" x1="${x(time)}" x2="${x(time)}" y1="${T - 4}" y2="${H - B}"/>`;
  return { x, duration, toTime: (px) => ((px - L) / (W - L - R)) * duration };
}

export function moveCursor(svg, chart, time) {
  const c = svg.querySelector('#chart-cursor');
  if (c && chart) {
    const v = chart.x(time);
    c.setAttribute('x1', v);
    c.setAttribute('x2', v);
  }
}
