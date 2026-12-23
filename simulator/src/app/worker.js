// Background computing: one worker for single jobs, a pool for the searches.
import { estimateCompression } from '../compression.js';
import { tuneDose } from '../tuning.js';

let worker = null;
let jobId = 0;
const jobs = new Map();
function startWorker() {
  try {
    worker = new Worker(new URL('../compute-worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => {
      const job = jobs.get(data.id);
      if (!job) return;
      if (data.progress !== undefined) return job.progress?.(data.progress, data.label);
      jobs.delete(data.id);
      if (data.ok) job.resolve(data.result);
      else job.reject(new Error(data.error));
    };
    // A worker that fails (out of memory, a script error) must not leave its jobs waiting forever.
    worker.onerror = (e) => {
      e.preventDefault?.();
      resetWorker(new Error('背景計算失敗，已重新啟動；請再試一次'));
    };
  } catch {
    worker = null;
  }
}
/** Stop the worker, fail its pending jobs with `error` and start a fresh one. */
export function resetWorker(error) {
  worker?.terminate();
  worker = null;
  const pending = [...jobs.values()];
  jobs.clear();
  for (const job of pending) job.reject(error);
  startWorker();
}
export const CANCELLED = '已取消';
startWorker();
export const slimRun = (run) => ({ config: run.config, summary: { deposits: run.summary.deposits }, path: run.path, pathLength: run.pathLength, gridStart: run.gridStart, cellLength: run.cellLength, maxHeight: run.maxHeight });
export function compute(type, payload, progress) {
  if (worker)
    return new Promise((resolve, reject) => {
      const id = ++jobId;
      jobs.set(id, { resolve, reject, progress });
      worker.postMessage({ id, type, payload });
    });
  // Fallback on the main thread (e.g. file:// without module workers).
  return new Promise((resolve, reject) =>
    setTimeout(() => {
      try {
        if (type === 'compress') resolve(estimateCompression(payload.run, { ...payload.heat, frames: payload.frames }));
        else if (type === 'tune') {
          const t = tuneDose(payload.config, payload.target, payload.knob);
          resolve({ config: t.config, key: t.key, reached: t.reached, fallback: t.fallback, deposited: t.run.summary.deposited });
        } else reject(new Error('此瀏覽器不支援背景計算，無法執行最佳化或時間估算'));
      } catch (e) {
        reject(e);
      }
    }, 30),
  );
}
/** Whether this browser runs the background workers. */
export const canCompute = () => worker !== null;
// The squeeze that follows every change of the settings has a worker of its own: a newer one replaces it at once,
// whatever the shared worker is doing.
let follower = null;
/** Run a job on the follower worker; `cancel()` stops it (its promise is then never settled). */
export function follow(type, payload, progress) {
  if (!canCompute()) return { promise: compute(type, payload, progress), cancel() {} };
  follower ??= new Worker(new URL('../compute-worker.js', import.meta.url), { type: 'module' });
  const w = follower;
  const drop = () => {
    w.terminate();
    if (follower === w) follower = null;
  };
  const promise = new Promise((resolve, reject) => {
    w.onmessage = ({ data }) => {
      if (data.progress !== undefined) return progress?.(data.progress, data.label);
      if (data.ok) resolve(data.result);
      else reject(new Error(data.error));
    };
    w.onerror = (e) => {
      e.preventDefault?.();
      drop();
      reject(new Error('背景計算失敗'));
    };
  });
  w.postMessage({ id: 0, type, payload });
  return { promise, cancel: drop };
}
// Robust settings search for the current path: a dose window that holds under ±tolerance, the dose set
// through the drive (motion fallback) or through the motion, and for a pattern also its pitch, inset and
// (optionally) the nozzle. A line or a dot has no pattern geometry, so only its dose is searched. The search
// runs on a pool of workers at one of four fineness levels; it can be stopped, keeping what it has found.
export const POOL_SIZE = Math.max(1, Math.min(8, (navigator.hardwareConcurrency || 4) - 1));
// Parallel evaluations: a pool of compute workers, closed when the search ends or is stopped.
export function createPool(size) {
  const queue = [];
  const busy = new Map();
  const idle = [];
  let alive = size;
  let closed = false;
  let seq = 0;
  const pump = () => {
    while (!closed && idle.length && queue.length) {
      const w = idle.pop();
      const job = queue.shift();
      job.id = ++seq;
      busy.set(w, job);
      w.postMessage({ id: job.id, type: job.type, payload: job.payload });
    }
  };
  const workers = Array.from({ length: size }, () => {
    const w = new Worker(new URL('../compute-worker.js', import.meta.url), { type: 'module' });
    w.onmessage = ({ data }) => {
      const job = busy.get(w);
      if (!job || data.id !== job.id || data.progress !== undefined) return;
      busy.delete(w);
      idle.push(w);
      if (data.ok) job.resolve(data.result);
      else job.reject(new Error(data.error));
      pump();
    };
    w.onerror = (e) => {
      e.preventDefault?.();
      const job = busy.get(w);
      busy.delete(w);
      job?.reject(new Error('背景計算失敗'));
      if (--alive <= 0) for (const j of queue.splice(0)) j.reject(new Error('背景計算失敗'));
    };
    idle.push(w);
    return w;
  });
  return {
    run: (type, payload) => (closed ? Promise.reject(new Error('已取消')) : new Promise((resolve, reject) => (queue.push({ type, payload, resolve, reject }), pump()))),
    close() {
      if (closed) return;
      closed = true;
      workers.forEach((w) => w.terminate());
      const error = new Error('已取消');
      for (const job of [...busy.values(), ...queue.splice(0)]) job.reject(error);
      busy.clear();
    },
  };
}
