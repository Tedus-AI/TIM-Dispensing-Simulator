// Start-up: load the saved settings, or the defaults, and start the frame loop.
import './style.css';
import { toast } from './app/dom.js';
import { askDose } from './app/dose.js';
import { readJson } from './app/storage.js';
import { RENDERERS, renderTab } from './app/fields.js';
import './app/help.js'; // binds the shortcuts and the help dialogs
import { applyRun, applySettings, fromGlassOnly, initialConfig, remember } from './app/run.js';
import { loadSavedScenarios, showScenarioCount } from './app/scenarios.js';
import { loop, scene } from './app/stage.js';
import { DEFAULT_HEAT, DEFAULT_PATTERN, S } from './app/state.js';
import { ENDING_DEFAULT, SHUTOFF_COMPARISON, simulate } from './engine.js';
import { isOldDefault } from './recipes.js';
import registry from '../../data/engineering_defaults_v0.3.json';

loadSavedScenarios();
showScenarioCount();
S.config = initialConfig();
// Continue from the settings of the last visit when they still simulate; else the research defaults.
const saved = readJson('tim-session');
let restored = false;
// The defaults of the versions before 3.4 (an N) missed the goals; someone who never changed them gets the new ones.
const oldDefault = saved?.keep === undefined && isOldDefault(saved, registry);
// v3.1 changed the default early shut-off from 10 mm to 0. A session saved by v3.0.0 that still holds the old
// default takes the new one (once: the session is saved again under this version); a value the user set stays.
if (saved?.version === '3.0.0' && saved.config?.shutoffDistance === SHUTOFF_COMPARISON) saved.config.shutoffDistance = ENDING_DEFAULT.value;
if (saved?.config && !oldDefault) {
  try {
    restored = applySettings(saved, { silent: true });
    if (restored && RENDERERS[saved.tab]) {
      S.tab = saved.tab;
      renderTab();
    }
  } catch {
    restored = false;
  }
}
if (!restored) {
  // An untouched old default keeps its dispenser.
  const architecture = oldDefault ? saved.config.architecture : 'R75';
  S.heat = DEFAULT_HEAT();
  S.pattern = DEFAULT_PATTERN();
  S.config = initialConfig('putty', architecture);
  applyRun(simulate(S.config));
  S.keep = { ml: S.run.summary.deposited, speed: null };
  askDose(S.keep.ml);
  remember();
}
if (oldDefault) toast('預設設定更新了：改用螺旋圖樣、膠量 1.30×，一打開就達標。原本的 N 形可在「路徑」分頁選回。');
if (restored)
  toast(fromGlassOnly(saved) ? '已接續上次的設定。現在多了「實際組裝」的壓合方式；你原本的設定維持透明板測試，要切換請到「壓合」分頁的「加壓板」。' : '已接續上次的設定（左下「恢復預設」可重來）');
requestAnimationFrame(loop);
// Development-only inspection surface for numerical/rendering acceptance checks.
if (import.meta.env.DEV) window.__scene = scene;
if (import.meta.env.DEV)
  window.timDiagnostics = () => ({
    config: structuredClone(S.config),
    heat: { ...S.heat },
    summary: structuredClone(S.run.summary),
    frame: { ...S.frame, deposits: Array.from(S.frame.deposits) },
    geometry: scene.geometryAudit(),
    tool: scene.tool.children.map((c) => ({ visible: c.visible, type: c.type, z: c.position.z, mat: c.material?.type })),
    toolPos: scene.tool.position.toArray(),
    camera: { mode: scene.mode, span: scene.currentSpan, left: scene.camera.left, right: scene.camera.right, top: scene.camera.top, zoom: scene.camera.zoom, position: scene.camera.position.toArray(), target: scene.controls.target.toArray(), host: [scene.host.clientWidth, scene.host.clientHeight] },
    press: S.press?.result.summary || null,
    playing: S.playing,
    duration: S.run.duration,
    warnings: S.run.warnings,
  });
