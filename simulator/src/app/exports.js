// Report, CSV, JSON and image export.
import registry from '../../../data/engineering_defaults_v0.3.json';
import { squeezeRheology } from '../compression.js';
import { CORNER_DEFAULTS, ENDING_DEFAULT, LABEL, MOTION_DEFAULTS, VERSION } from '../engine.js';
import { HARDWARE_REFERENCES } from '../hardware-reference.js';
import { MATERIALS } from '../materials.js';
import { beadMatch, judge, metricsOf } from '../optimize.js';
import { plateOf } from '../overflow.js';
import { PARAMETER_UPDATES } from '../parameters.js';
import { stackedBead } from '../stacking.js';
import { buildReport } from '../ui/report.js';
import { PATTERN_NAMES } from '../ui/template.js';
import { PLATE_NAMES } from '../ui/verdicts.js';
import { toast } from './dom.js';
import { doseTargetMl, requiredMl } from './dose.js';
import { pressReady } from './press.js';
import { describe } from './run.js';
import { scene, viewLabel } from './stage.js';
import { AIR_MODE_NAMES, S } from './state.js';
import { toleranceView } from './tolerance.js';

export function download(content, name, type) {
  const a = document.createElement('a');
  const url = URL.createObjectURL(content instanceof Blob ? content : new Blob([content], { type }));
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function exportRecord() {
  return {
    application: 'TIM Dispensing Lab',
    version: VERSION,
    date: new Date().toISOString(),
    label: LABEL,
    validatedAgainstHardware: false,
    parameterRegistryVersion: registry.schema_version,
    parameterUpdates: PARAMETER_UPDATES,
    modelAssumptions: {
      flow: 'delayed_first_order',
      puttyFlowLaw: 'tds_reference_point_power_law_tube',
      motion: S.config.cornerMode === 'junction' ? 'lookahead_trapezoid_junction_deviation' : 'single_arc_length_trapezoid',
      lineGeometry: 'shared_half_ellipse_rings_total_volume_normalized_pressed_to_standoff_within_nozzle_reach',
      pointGeometry: 'spherical_cap_pressed_to_standoff_within_nozzle_reach',
      surfaceAllocation: 'outlet_before_first_lift_only_except_legacy',
      squeeze: `parallel_plate_hele_shaw_constant_force_to_spacer_${S.heat.airMode}_air_${plateOf(S.heat) === 'part' ? 'component_sized_plate' : 'larger_glass_plate'}`,
      overflow: 'squeezeOutMm_contains_95_percent_of_the_glue_edge_squeezeOutMaxMm_is_the_farthest_point',
      thermal: 'one_dimensional_bulk_plus_tds_derived_contact',
      hardwareAppearance: 'reference_envelopes_with_assumed_details_not_OEM_CAD',
    },
    config: S.config,
    heatSource: S.heat,
    pattern: S.pattern,
    doseTarget: { ...S.dose, targetMl: doseTargetMl(), requiredMl: requiredMl() },
    hardwareReference: HARDWARE_REFERENCES[S.config.architecture],
    material: MATERIALS[S.config.material],
    referenceParameters: registry.parameters,
    additionalDefaults: [ENDING_DEFAULT, ...MOTION_DEFAULTS, ...CORNER_DEFAULTS],
    sources: registry.sources,
    warnings: S.run.warnings,
    issues: S.run.issues,
    summary: S.run.summary,
    motion: S.run.motion,
    goals: S.goals,
    toleranceCheck: toleranceView(),
    compression: S.press && !S.press.stale && !S.press.coarse ? { settings: S.press.settings, summary: S.press.result.summary, voids: S.press.result.voids.slice(0, 50), warnings: S.press.result.warnings, baseline: S.pressBaseline } : null,
    baseline: S.baseline ? { config: S.baseline.config, summary: S.baseline.summary } : null,
    view: { mode: scene.mode, projection: scene.projection, isoCorner: scene.isoCorner, freeOrbit: scene.freeOrbit, time: S.frame.t, cameraPosition: scene.camera.position.toArray(), cameraTarget: scene.controls.target.toArray() },
    note: '工件檔案不內嵌，僅保存名稱與雜湊；重新載入需原檔。',
  };
}
export async function exportConfig() {
  if (await pressReady('算完壓合後匯出…')) download(JSON.stringify(exportRecord(), null, 2), 'TIM_工程假設_試驗配置.json', 'application/json');
}
export async function exportCsv() {
  if (!(await pressReady('算完壓合後匯出…'))) return;
  const cols = [
    ['t', 'time_s'],
    ['command', 'command_0_1'],
    ['target', 'target_mL_s'],
    ['q', 'outflow_mL_s'],
    ['output', 'outlet_mL'],
    ['mass', 'mass_g'],
    ['s', 'arc_length_mm'],
    ['x', 'TCP_X_mm'],
    ['y', 'TCP_Y_mm'],
    ['z', 'TCP_Z_mm'],
    ['speed', 'speed_mm_s'],
    ['remaining', 'cartridge_mL'],
    ['pending', 'pending_mL'],
    ['fixed', 'fixed_primed_mL'],
    ['balance', 'balance_error_mL'],
    ['deposited', 'deposited_mL'],
    ['offSurface', 'off_surface_mL'],
    ['recovered', 'recovered_pending_mL'],
    ['vx', 'velocity_X_mm_s'],
    ['vy', 'velocity_Y_mm_s'],
    ['vz', 'velocity_Z_mm_s'],
    ['phase', 'phase'],
    ['depositionBalance', 'deposition_balance_mL'],
  ];
  const quote = (v) => '"' + String(v).replaceAll('"', '""') + '"';
  const rec = exportRecord();
  const meta = JSON.stringify({ config: S.config, heatSource: S.heat, sourceVersion: registry.schema_version, parameterUpdates: PARAMETER_UPDATES.map((p) => [p.id, p.value]), modelAssumptions: rec.modelAssumptions, compression: rec.compression?.summary || null, ending: S.run.ending, warnings: S.run.warnings });
  const lines = [
    ['label', 'app_version', 'profile', ...cols.map((c) => c[1]), 'run_metadata_json_first_row'].join(','),
    ...S.run.frames.map((f, i) => [LABEL, VERSION, S.config.profile, ...cols.map(([k]) => f[k]), i === 0 ? meta : ''].map(quote).join(',')),
  ];
  download('﻿' + lines.join('\r\n'), 'TIM_未校準_試驗結果.csv', 'text/csv;charset=utf-8');
}
// One self-contained HTML page (print it to PDF): settings, results, press, tolerance check and the 3D view.
export async function exportReport() {
  if (!(await pressReady('算完壓合後匯出報告…'))) return;
  const pressed = S.press;
  const html = buildReport({
    version: VERSION,
    label: LABEL,
    config: S.config,
    heat: S.heat,
    pattern: S.pattern,
    run: S.run,
    material: MATERIALS[S.config.material],
    required: requiredMl(),
    bead: beadMatch(S.run),
    stack: stackedBead(S.run),
    press: pressed.result,
    tolerance: toleranceView(),
    judgement: judge(metricsOf(S.run, pressed.result), S.goals),
    goals: S.goals,
    rheology: squeezeRheology(S.config, S.heat),
    image: scene.screenshot(),
    viewLabel: viewLabel(),
    pressedView: S.stage === 'press',
    describe: describe(S.config, S.heat),
    patternName: S.config.mode === 'pattern' ? PATTERN_NAMES[S.pattern.pattern] : S.config.mode === 'line' ? '直線' : '單點',
    airModeName: AIR_MODE_NAMES[S.heat.airMode],
  });
  download(html, `TIM_未校準_試驗報告_${new Date().toISOString().slice(0, 10)}.html`, 'text/html;charset=utf-8');
  toast('已匯出報告（HTML）：用瀏覽器開啟後可列印成 PDF', 'ok');
}
export async function exportImage() {
  const im = new Image();
  im.src = scene.screenshot();
  await im.decode();
  const cv = document.createElement('canvas');
  cv.width = im.width;
  cv.height = im.height + 110;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#f4f6f8';
  ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.drawImage(im, 0, 0);
  ctx.fillStyle = '#16181b';
  ctx.font = 'bold 20px sans-serif';
  ctx.fillText(`TIM 點膠研究室 v${VERSION} · ${LABEL}`, 24, im.height + 32);
  ctx.font = '15px sans-serif';
  ctx.fillStyle = '#4f5157';
  ctx.fillText(`${describe(S.config, S.heat)} · t=${S.frame.t.toFixed(3)} s · 沉積 ${S.run.summary.deposited.toFixed(4)} mL`, 24, im.height + 60);
  const p = S.press && !S.press.stale ? S.press.result.summary : null;
  const pressed = S.stage === 'press';
  ctx.fillText(
    p ? `壓合估算（${PLATE_NAMES[p.plate]}）：覆蓋 ${p.coveredPercent.toFixed(1)}% · 夾氣 ${p.voidCount} 處 ${p.voidAreaMm2.toFixed(1)} mm² · 溫升 ${p.thermal.rise.toFixed(2)} °C（未校準）` : '工件沉積與離面後出膠分帳；虛線為針尖路徑，非膠絲。mm 真實比例。',
    24,
    im.height + 86,
  );
  cv.toBlob((b) => download(b, pressed ? 'TIM_未校準_壓合畫面.png' : 'TIM_未校準_點膠畫面.png', 'image/png'));
}
