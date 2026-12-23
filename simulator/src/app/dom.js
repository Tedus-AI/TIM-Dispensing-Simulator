// Page shell: selectors, number and HTML formatting, browser storage, tooltips, toasts and the busy overlay.
// Importing this module mounts the page template, so every other module can bind its controls on load.
import { VERSION } from '../engine.js';
import { pageTemplate } from '../ui/template.js';
import { S } from './state.js';
import { store } from './storage.js';

export const $ = (s, root = document) => root.querySelector(s);
export const $$ = (s, root = document) => [...root.querySelectorAll(s)];
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const fmt = (n, d = 3) => (Number.isFinite(n) ? Number(n).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) : '—');
export const clean = (n) => (Number.isFinite(n) ? +Number(n).toPrecision(6) : n);
// Hover note: a small circled "?" next to what it explains; the text shows on hover, focus or tap.
export const tip = (text) => (text ? `<span class="tip" tabindex="0" role="img" aria-label="${esc(text)}" data-tip="${esc(text)}">?</span>` : '');
export const BAR = 0.0689475729;
$('#app').innerHTML = pageTemplate(VERSION);
// One floating box for every [data-tip]: shown in the top layer (above dialogs, never clipped by a scroll
// area), placed below the target or above it near the bottom of the window.
const tipbox = $('#tipbox');
const canPopover = typeof tipbox.showPopover === 'function';
let tipFor = null;
function showTip(el) {
  const text = el.dataset.tip;
  if (!text) return;
  if (!canPopover) {
    el.title = text;
    return;
  }
  tipFor = el;
  tipbox.textContent = text;
  if (!tipbox.matches(':popover-open')) tipbox.showPopover();
  const r = el.getBoundingClientRect();
  const b = tipbox.getBoundingClientRect();
  const m = 8;
  const left = Math.min(window.innerWidth - b.width - m, Math.max(m, r.left + r.width / 2 - b.width / 2));
  let top = r.bottom + 6;
  if (top + b.height > window.innerHeight - m) top = Math.max(m, r.top - b.height - 6);
  tipbox.style.left = `${left}px`;
  tipbox.style.top = `${top}px`;
}
function hideTip() {
  if (!tipFor) return;
  tipFor = null;
  if (canPopover && tipbox.matches(':popover-open')) tipbox.hidePopover();
}
document.addEventListener('pointerover', (e) => {
  const el = e.target.closest?.('[data-tip]');
  if (el) {
    if (el !== tipFor) showTip(el);
  } else hideTip();
});
document.addEventListener('pointerout', (e) => {
  if (tipFor && !tipFor.contains(e.relatedTarget)) hideTip();
});
document.addEventListener('focusin', (e) => {
  const el = e.target.closest?.('[data-tip]');
  if (el) showTip(el);
});
document.addEventListener('focusout', () => hideTip());
document.addEventListener('scroll', () => hideTip(), true);
window.addEventListener('resize', () => hideTip());
// A "?" inside a group heading explains the group; tapping it must not fold the group.
document.addEventListener(
  'click',
  (e) => {
    const t = e.target.closest?.('.tip');
    if (!t) return;
    if (t.closest('summary, label')) e.preventDefault();
    showTip(t);
  },
  true,
);
export const theme = store.get('tim-theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
document.documentElement.dataset.theme = theme;
export function toast(text, kind = '') {
  const t = $('#toast');
  t.textContent = text;
  // In the browser's top layer, opened again each time: an open dialog would otherwise cover and blur it.
  if (canPopover) {
    if (t.matches(':popover-open')) t.hidePopover();
    t.showPopover();
  }
  t.className = `visible ${kind}`;
  clearTimeout(toast.timer);
  // Longer messages stay longer (about nine characters a second).
  toast.timer = setTimeout(() => (t.className = ''), Math.max(4200, text.length * 110));
}
// One busy indicator on the stage for every background calculation: what is running, how far, and a way out.
export function beginBusy(text, { cancel = null } = {}) {
  S.busy = true;
  document.body.classList.add('busy');
  $('#busy-text').textContent = text;
  $('#busy-bar').style.width = '0%';
  $('#busy .progress').hidden = true;
  $('#busy-cancel').hidden = !cancel;
  $('#busy-cancel').disabled = false;
  $('#busy-cancel').onclick = cancel
    ? () => {
        $('#busy-cancel').disabled = true;
        cancel();
      }
    : null;
  $('#busy').hidden = false;
}
export function busyProgress(fraction, label) {
  $('#busy .progress').hidden = false;
  $('#busy-bar').style.width = `${Math.round(Math.min(1, Math.max(0, fraction)) * 100)}%`;
  if (label) $('#busy-text').textContent = label;
}
export function endBusy() {
  S.busy = false;
  document.body.classList.remove('busy');
  $('#busy').hidden = true;
}
