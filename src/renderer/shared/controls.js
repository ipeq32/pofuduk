// Pofuduk's own form controls, so no window shows a browser or OS widget: drop-down lists,
// sliders, number steppers, time pickers, a combo box with suggestions and tooltips.
// Pop-ups live in one top-level layer (they can't be clipped by a scrolling page), flip upward
// near the bottom of the window and scroll when long. Every control carries data-control, so
// pages can tell "the user is busy with a control" (don't re-render under it, Escape is local).

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const CHEVRON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 10l5 5 5-5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const CHECK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}
function layer() {
  let l = document.getElementById('pf-layer');
  if (!l) { l = el('div'); l.id = 'pf-layer'; document.body.append(l); }
  return l;
}

// ---- pop-over ------------------------------------------------------------------------------
let openPop = null;
export const isPopupOpen = () => !!openPop;
export function closePopups() { openPop?.close(); }
/** True while the user is working a control: focus in a field or one of ours, or a list is open. */
export function busyWithControl() {
  const a = document.activeElement;
  return !!openPop || !!(a && a.closest && a.closest('input, textarea, [data-control]'));
}

function popover(anchor, panel, { onClose, maxH = 300, matchWidth = true } = {}) {
  closePopups();
  panel.classList.add('pf-pop');
  layer().append(panel);
  const place = () => {
    const r = anchor.getBoundingClientRect(), vw = innerWidth, vh = innerHeight;
    if (matchWidth) panel.style.minWidth = `${Math.round(r.width)}px`;
    panel.style.maxHeight = 'none';
    const natural = panel.offsetHeight, below = vh - r.bottom - 10, above = r.top - 10;
    const up = natural > below && above > below;
    const hgt = Math.min(natural, maxH, Math.max(96, up ? above : below));
    panel.style.maxHeight = `${hgt}px`;
    const w = panel.offsetWidth;
    panel.style.left = `${Math.round(clamp(r.left, 8, Math.max(8, vw - w - 8)))}px`;
    panel.style.top = `${Math.round(up ? r.top - 6 - hgt : r.bottom + 6)}px`;
    panel.classList.toggle('up', up);
  };
  const onDown = (e) => { if (!panel.contains(e.target) && !anchor.contains(e.target)) close(); };
  const onScroll = (e) => { if (!panel.contains(e.target)) close(); };
  const handle = { open: true, panel, place, close };
  function close() {
    if (!handle.open) return;
    handle.open = false;
    panel.classList.add('closing');
    setTimeout(() => panel.remove(), 120);
    document.removeEventListener('mousedown', onDown, true);
    document.removeEventListener('scroll', onScroll, true);
    window.removeEventListener('blur', close); window.removeEventListener('resize', place);
    if (openPop === handle) openPop = null;
    onClose?.();
  }
  place();
  document.addEventListener('mousedown', onDown, true);
  document.addEventListener('scroll', onScroll, true);
  window.addEventListener('blur', close); window.addEventListener('resize', place);
  openPop = handle;
  return handle;
}

// a list of options inside a pop-over, driven by the keyboard of whoever owns it
function optionList(items, current, onPick) {
  const panel = el('div', 'pf-list'); panel.setAttribute('role', 'listbox');
  const rows = items.map((o, i) => {
    const r = el('div', `pf-opt${o.v === current ? ' sel' : ''}`);
    r.setAttribute('role', 'option');
    const t = el('span', 'pf-opt-t', o.l); r.append(t);
    if (o.d) r.append(el('span', 'pf-opt-d', o.d));
    const tick = el('span', 'pf-opt-tick'); tick.innerHTML = o.v === current ? CHECK : ''; r.append(tick);
    r.addEventListener('mousemove', () => api.set(i));
    r.addEventListener('mousedown', (e) => e.preventDefault());       // keep the focus on the owner
    r.addEventListener('click', () => onPick(i));
    panel.append(r);
    return r;
  });
  if (!items.length) panel.append(el('div', 'pf-empty', 'Seçenek yok'));
  const api = {
    panel, active: -1,
    set(i, scroll) {
      if (!rows.length) return;
      i = clamp(i, 0, rows.length - 1);
      rows[api.active]?.classList.remove('act'); rows[i].classList.add('act'); api.active = i;
      if (scroll) rows[i].scrollIntoView({ block: 'nearest' });
    },
    key(e) {
      const n = rows.length, page = 6;
      const go = { ArrowDown: 1, ArrowUp: -1, PageDown: page, PageUp: -page }[e.key];
      if (go) { e.preventDefault(); api.set(api.active < 0 ? 0 : api.active + go, true); return true; }
      if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); api.set(e.key === 'Home' ? 0 : n - 1, true); return true; }
      if (e.key === 'Enter' && api.active >= 0) { e.preventDefault(); onPick(api.active); return true; }
      return false;
    },
  };
  return api;
}

// ---- drop-down list ------------------------------------------------------------------------
/** options: [[value, label, detail?]]. The element has .value and fires 'change'. */
export function dropdown({ value, options = [], onChange, placeholder = 'Seç…', className = '', disabled = false } = {}) {
  let opts = norm(options), cur = value == null ? '' : String(value), pop = null, list = null, typed = '', typedAt = 0;
  const btn = el('button', `pf-select ${className}`.trim());
  btn.type = 'button'; btn.dataset.control = 'select'; btn.disabled = disabled;
  btn.setAttribute('aria-haspopup', 'listbox'); btn.setAttribute('aria-expanded', 'false');
  const lab = el('span', 'pf-select-label'); const chev = el('span', 'pf-chev'); chev.innerHTML = CHEVRON;
  btn.append(lab, chev);
  function norm(o) { return o.map(x => Array.isArray(x) ? { v: String(x[0]), l: String(x[1] ?? x[0]), d: x[2] } : { v: String(x), l: String(x) }); }
  function show() {
    const o = opts.find(x => x.v === cur);
    lab.textContent = o ? o.l : (cur || placeholder);
    lab.classList.toggle('ph', !o && !cur);
  }
  function pick(i) {
    const o = opts[i]; pop?.close(); btn.focus({ preventScroll: true });
    if (!o || o.v === cur) return;
    cur = o.v; show();
    onChange?.(o.v);
    btn.dispatchEvent(new Event('change', { bubbles: true }));
  }
  function open() {
    if (btn.disabled) return;
    list = optionList(opts, cur, pick);
    pop = popover(btn, list.panel, { onClose: () => { pop = null; btn.classList.remove('open'); btn.setAttribute('aria-expanded', 'false'); } });
    btn.classList.add('open'); btn.setAttribute('aria-expanded', 'true');
    list.set(Math.max(0, opts.findIndex(x => x.v === cur)), true);
  }
  btn.addEventListener('click', () => (pop ? pop.close() : open()));
  btn.addEventListener('keydown', (e) => {
    if (!pop) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) { e.preventDefault(); open(); }
      return;
    }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); pop.close(); return; }
    if (e.key === 'Tab') { pop.close(); return; }
    if (e.key === ' ') { e.preventDefault(); if (list.active >= 0) pick(list.active); return; }
    if (list.key(e)) return;
    if (e.key.length === 1) {                                   // type to jump
      const t = performance.now(); typed = (t - typedAt > 700 ? '' : typed) + e.key.toLocaleLowerCase('tr'); typedAt = t;
      const i = opts.findIndex(o => o.l.toLocaleLowerCase('tr').startsWith(typed));
      if (i >= 0) list.set(i, true);
    }
  });
  Object.defineProperty(btn, 'value', { get: () => cur, set: (v) => { cur = v == null ? '' : String(v); show(); } });
  btn.setOptions = (o, v) => { opts = norm(o); if (v !== undefined) cur = v == null ? '' : String(v); show(); };
  show();
  return btn;
}

// ---- slider --------------------------------------------------------------------------------
export function slider({ min = 0, max = 1, step = 0.05, value = 0, format = (v) => String(v), onInput, onChange, className = '' } = {}) {
  const dec = (String(step).split('.')[1] || '').length;
  const snap = (x) => Number(clamp(Math.round((x - min) / step) * step + min, min, max).toFixed(dec));
  let v = snap(Number(value)), startV = v, keyTimer = null;
  const wrap = el('div', `pf-slider ${className}`.trim());
  wrap.tabIndex = 0; wrap.dataset.control = 'slider';
  wrap.setAttribute('role', 'slider'); wrap.setAttribute('aria-valuemin', min); wrap.setAttribute('aria-valuemax', max);
  const track = el('div', 'pf-track'), fill = el('div', 'pf-fill'), thumb = el('div', 'pf-thumb'), out = el('span', 'pf-slider-val');
  track.append(fill, thumb); wrap.append(track, out);
  const draw = () => {
    const f = max > min ? (v - min) / (max - min) : 0;
    fill.style.width = `${f * 100}%`; thumb.style.left = `${f * 100}%`;
    out.textContent = format(v); wrap.setAttribute('aria-valuenow', v);
  };
  const set = (nv) => { nv = snap(nv); if (nv === v) return; v = nv; draw(); onInput?.(v); };
  const commit = () => { if (v !== startV) { startV = v; onChange?.(v); wrap.dispatchEvent(new Event('change', { bubbles: true })); } };
  const fromX = (x) => { const r = track.getBoundingClientRect(); return min + clamp((x - r.left) / r.width, 0, 1) * (max - min); };
  track.addEventListener('pointerdown', (e) => {
    e.preventDefault(); wrap.focus({ preventScroll: true }); track.setPointerCapture(e.pointerId);
    wrap.classList.add('drag'); set(fromX(e.clientX));
    const move = (ev) => set(fromX(ev.clientX));
    const up = () => { wrap.classList.remove('drag'); track.removeEventListener('pointermove', move); track.removeEventListener('pointerup', up); track.removeEventListener('pointercancel', up); commit(); };
    track.addEventListener('pointermove', move); track.addEventListener('pointerup', up); track.addEventListener('pointercancel', up);
  });
  wrap.addEventListener('keydown', (e) => {
    const d = { ArrowRight: step, ArrowUp: step, ArrowLeft: -step, ArrowDown: -step, PageUp: step * 10, PageDown: -step * 10 }[e.key];
    if (d == null && e.key !== 'Home' && e.key !== 'End') return;
    e.preventDefault();
    set(e.key === 'Home' ? min : e.key === 'End' ? max : v + d);
    clearTimeout(keyTimer); keyTimer = setTimeout(commit, 350);       // one save per burst of keys
  });
  Object.defineProperty(wrap, 'value', { get: () => v, set: (nv) => { v = startV = snap(Number(nv)); draw(); } });
  draw();
  return wrap;
}

// ---- number stepper ------------------------------------------------------------------------
export function stepper({ min = 0, max = 100, step = 1, value = 0, suffix = '', onChange, className = '' } = {}) {
  let v = Number(value), timer = null;
  const wrap = el('div', `pf-stepper ${className}`.trim()); wrap.dataset.control = 'stepper';
  const minus = el('button', 'pf-step', '−'), plus = el('button', 'pf-step', '+');
  minus.type = plus.type = 'button'; minus.tabIndex = plus.tabIndex = -1;
  minus.setAttribute('aria-label', 'azalt'); plus.setAttribute('aria-label', 'artır');
  const input = el('input', 'pf-step-in'); input.type = 'text'; input.inputMode = 'numeric'; input.spellcheck = false; input.autocomplete = 'off';
  const unit = suffix ? el('span', 'pf-step-unit', suffix) : null;
  wrap.append(minus, input, ...(unit ? [unit] : []), plus);
  const draw = () => { input.value = String(v); minus.disabled = v <= min; plus.disabled = v >= max; };
  const commit = (nv) => {
    nv = clamp(Math.round(nv / step) * step, min, max);
    if (!Number.isFinite(nv)) { draw(); return; }
    const changed = nv !== v; v = nv; draw();
    if (changed) { clearTimeout(timer); timer = setTimeout(() => { onChange?.(v); wrap.dispatchEvent(new Event('change', { bubbles: true })); }, 300); }
  };
  minus.addEventListener('mousedown', (e) => e.preventDefault()); plus.addEventListener('mousedown', (e) => e.preventDefault());
  minus.addEventListener('click', () => commit(v - step)); plus.addEventListener('click', () => commit(v + step));
  input.addEventListener('input', () => { input.value = input.value.replace(/[^\d-]/g, ''); });
  input.addEventListener('blur', () => commit(Number(input.value)));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); commit(Number(input.value)); input.select(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); commit(v + step); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); commit(v - step); }
  });
  wrap.addEventListener('wheel', (e) => { if (document.activeElement !== input) return; e.preventDefault(); commit(v + (e.deltaY < 0 ? step : -step)); }, { passive: false });
  Object.defineProperty(wrap, 'value', { get: () => v, set: (nv) => { v = Number(nv); draw(); } });
  draw();
  return wrap;
}

// ---- time picker -----------------------------------------------------------------------------
export function timePicker({ value = '00:00', onChange, className = '' } = {}) {
  let [hh, mm] = String(value).split(':').map(x => String(Number(x) || 0).padStart(2, '0'));
  const pad = (n) => String(n).padStart(2, '0');
  const hours = Array.from({ length: 24 }, (_, i) => [pad(i), pad(i)]);
  const mins = Array.from({ length: 12 }, (_, i) => pad(i * 5));
  if (!mins.includes(mm)) mins.push(mm), mins.sort();
  const wrap = el('div', `pf-time ${className}`.trim()); wrap.dataset.control = 'time';
  const fire = () => { onChange?.(`${hh}:${mm}`); wrap.dispatchEvent(new Event('change', { bubbles: true })); };
  const h = dropdown({ value: hh, options: hours, className: 'pf-time-part', onChange: (v) => { hh = v; fire(); } });
  const m = dropdown({ value: mm, options: mins.map(x => [x, x]), className: 'pf-time-part', onChange: (v) => { mm = v; fire(); } });
  wrap.append(h, el('span', 'pf-time-sep', ':'), m);
  Object.defineProperty(wrap, 'value', { get: () => `${hh}:${mm}` });
  return wrap;
}

// ---- combo box: free text with a list of suggestions -------------------------------------------
export function combobox({ value = '', placeholder = '', suggestions = [], onChange, className = '' } = {}) {
  let sugg = [...suggestions], pop = null, list = null, shown = [], committed = String(value || '');
  const wrap = el('div', `pf-combo ${className}`.trim()); wrap.dataset.control = 'combo';
  const input = el('input', 'pf-combo-in'); input.type = 'text'; input.placeholder = placeholder;
  input.value = committed; input.spellcheck = false; input.autocomplete = 'off';
  const more = el('button', 'pf-combo-btn'); more.type = 'button'; more.tabIndex = -1; more.innerHTML = CHEVRON; more.setAttribute('aria-label', 'öneriler');
  wrap.append(input, more);
  const commit = () => {
    const v = input.value.trim();
    if (v === committed) return;
    committed = v; onChange?.(v); wrap.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const pick = (i) => { const o = shown[i]; if (o) input.value = o.v; pop?.close(); commit(); input.focus({ preventScroll: true }); };
  function open(all) {
    const q = all ? '' : input.value.trim().toLocaleLowerCase('tr');
    shown = sugg.filter(s => !q || s.toLocaleLowerCase('tr').includes(q)).slice(0, 200).map(s => ({ v: s, l: s }));
    if (!shown.length) { pop?.close(); return; }
    list = optionList(shown, input.value.trim(), pick);
    if (pop) pop.close();
    pop = popover(wrap, list.panel, { onClose: () => { pop = null; wrap.classList.remove('open'); } });
    wrap.classList.add('open');
  }
  input.addEventListener('input', () => open(false));
  input.addEventListener('blur', () => { setTimeout(() => { if (!wrap.contains(document.activeElement)) { pop?.close(); commit(); } }, 0); });
  input.addEventListener('keydown', (e) => {
    if (pop) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); pop.close(); return; }
      if (list.key(e)) return;
      if (e.key === 'Tab') pop.close();
    } else if (e.key === 'ArrowDown') { e.preventDefault(); open(true); list?.set(0, true); return; }
    if (e.key === 'Enter') { e.preventDefault(); commit(); }
  });
  more.addEventListener('mousedown', (e) => e.preventDefault());
  more.addEventListener('click', () => { if (pop) pop.close(); else { input.focus({ preventScroll: true }); open(true); } });
  Object.defineProperty(wrap, 'value', { get: () => input.value.trim(), set: (v) => { input.value = committed = String(v || ''); } });
  wrap.setSuggestions = (list2) => { sugg = [...list2]; if (document.activeElement === input) open(true); };
  wrap.input = input;
  return wrap;
}

// ---- tooltips ----------------------------------------------------------------------------------
// title="" attributes are taken over (the OS tooltip never shows); data-tip works too.
export function initTooltips(root = document) {
  const adopt = (n) => { const t = n.getAttribute('title'); n.removeAttribute('title'); if (t) { n.dataset.tip = t; if (!n.getAttribute('aria-label') && !n.textContent.trim()) n.setAttribute('aria-label', t); } };
  root.querySelectorAll('[title]').forEach(adopt);
  new MutationObserver((muts) => {
    for (const m of muts) {
      if (m.type === 'attributes') { if (m.target.hasAttribute?.('title')) adopt(m.target); continue; }
      for (const n of m.addedNodes) if (n.nodeType === 1) { if (n.hasAttribute('title')) adopt(n); n.querySelectorAll?.('[title]').forEach(adopt); }
    }
  }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['title'] });

  let tip = null, timer = null, target = null;
  const hide = () => { clearTimeout(timer); timer = null; target = null; if (tip) { const t = tip; tip = null; t.classList.add('closing'); setTimeout(() => t.remove(), 120); } };
  const show = () => {
    if (!target?.isConnected) return;
    const text = target.dataset.tip; if (!text) return;
    tip = el('div', 'pf-tip', text); layer().append(tip);
    const r = target.getBoundingClientRect(), w = tip.offsetWidth, hgt = tip.offsetHeight;
    const below = r.top - hgt - 8 < 4;
    tip.style.left = `${Math.round(clamp(r.left + r.width / 2 - w / 2, 6, innerWidth - w - 6))}px`;
    tip.style.top = `${Math.round(below ? r.bottom + 8 : r.top - hgt - 8)}px`;
    tip.classList.toggle('below', below);
  };
  document.addEventListener('mouseover', (e) => {
    const t = e.target.closest?.('[data-tip]');
    if (t === target) return;
    hide();
    if (t) { target = t; timer = setTimeout(show, 420); }
  });
  document.addEventListener('mouseout', (e) => { if (target && !target.contains(e.relatedTarget)) hide(); });
  document.addEventListener('mousedown', hide, true);
  document.addEventListener('keydown', hide, true);
  document.addEventListener('scroll', hide, true);
  window.addEventListener('blur', hide);
}
