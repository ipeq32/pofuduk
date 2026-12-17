// The pop-up menu page (see src/main/menu.js): renders the item model, slides into submenus,
// works with the mouse and the keyboard, and tells the main process how big it is.
const api = window.pofuduk;
const root = document.getElementById('menu');
let model = [], path = [], active = -1, rows = [];

const S = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const ICONS = {
  chat: S('<path d="M5 18.5l-1 3 3.5-1.5A9 8 0 1 0 5 18.5z"/><path d="M8.5 11h.01M12 11h.01M15.5 11h.01"/>'),
  play: S('<path d="M7 5.5v13l11-6.5z"/>'),
  dance: S('<path d="M9 18V6l10-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/>'),
  wave: S('<path d="M7 11V6.5a1.5 1.5 0 0 1 3 0V11M10 10V4.5a1.5 1.5 0 0 1 3 0V10M13 10V5.5a1.5 1.5 0 0 1 3 0V12M16 9a1.5 1.5 0 0 1 3 0v4a7 7 0 0 1-7 7h-.5A6.5 6.5 0 0 1 6 16.6L4.2 13a1.5 1.5 0 0 1 2.6-1.5L7 12"/>'),
  jump: S('<path d="M12 19V5M6 11l6-6 6 6"/><path d="M5 21h14"/>'),
  bamboo: S('<path d="M10 2.5v19M10 8h0M10 14.5h0"/><path d="M7.5 8h5M7.5 14.5h5M10 8c2-2 5-2.5 7.5-1.5M10 14.5c2.2-1.5 5-1.6 7-.5"/>'),
  tea: S('<path d="M4.5 10.5h12v3.5a5.5 5.5 0 0 1-5.5 5.5h-1A5.5 5.5 0 0 1 4.5 14z"/><path d="M16.5 11.5H18a2.5 2.5 0 0 1 0 5h-2.2"/><path d="M8.5 3.5c-.9 1.1.9 2.2 0 3.5M12.5 3.5c-.9 1.1.9 2.2 0 3.5"/>'),
  spin: S('<path d="M20 12a8 8 0 1 1-2.3-5.6"/><path d="M20 4v4.5h-4.5"/>'),
  walk: S('<circle cx="13" cy="4.5" r="1.8"/><path d="M9.5 21l2.5-6 3 3v3M8 12l2-4 3 1 2 3 3 1"/>'),
  sit: S('<path d="M3 15h18M7 15v5M17 15v5"/><path d="M9 15V9a3 3 0 0 1 6 0v6"/>'),
  sleep: S('<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>'),
  sun: S('<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.6 4.6L6 6M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4L6 18M18 6l1.4-1.4"/>'),
  wander: S('<path d="M4 19c4 0 4-6 8-6s4 6 8 6"/><circle cx="12" cy="7" r="2.5"/>'),
  gravity: S('<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>'),
  sound: S('<path d="M4 9.5h3.5L12 6v12l-4.5-3.5H4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>'),
  hide: S('<path d="M3 3l18 18M10.6 6.1A9.6 9.6 0 0 1 12 6c6 0 9.5 6 9.5 6a16 16 0 0 1-3 3.6M6.4 7.4A16 16 0 0 0 2.5 12S6 18 12 18a9.4 9.4 0 0 0 4.2-1"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>'),
  show: S('<path d="M2.5 12S6 6 12 6s9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6z"/><circle cx="12" cy="12" r="3"/>'),
  stop: S('<rect x="6.5" y="6.5" width="11" height="11" rx="2.5"/>'),
  gear: S('<circle cx="12" cy="12" r="3"/><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M5.5 18.5l1.7-1.7M16.8 7.2l1.7-1.7"/>'),
  quit: S('<path d="M12 3v8"/><path d="M6.4 6.6a8 8 0 1 0 11.2 0"/>'),
  ball: S('<circle cx="12" cy="12" r="8.5"/><path d="M12 3.5c-3 3-3 14 0 17M3.6 10.5c5 1.5 11.8 1.5 16.8 0"/>'),
  bird: S('<path d="M4 13c0-4 3-7 7-7 3 0 5 2 5.5 4.5L20 12l-3.4 1.2C16 17 13.5 19 10 19c-3.5 0-6-2.5-6-6z"/><path d="M8 12.5c1.5 1.5 4 1.5 5.5-.5"/>'),
  peek: S('<circle cx="12" cy="12" r="8.5"/><path d="M7 10c1 .9 2.5.9 3.5 0M13.5 10c1 .9 2.5.9 3.5 0M9 15c1.8 1.4 4.2 1.4 6 0"/>'),
  clock: S('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>'),
  download: S('<path d="M12 4v11"/><path d="M7.5 10.5L12 15l4.5-4.5"/><path d="M5 19.5h14"/>'),
};
const CHEV_R = S('<path d="M10 7l5 5-5 5"/>'), CHEV_L = S('<path d="M14 7l-5 5 5 5"/>');

const level = () => path.reduce((items, i) => items[i]?.sub || [], model);
const titleOf = () => path.reduce((acc, i, k) => { const items = path.slice(0, k).reduce((it, j) => it[j].sub, model); return items[i]?.label || acc; }, '');

function render(slide) {
  root.innerHTML = ''; rows = []; active = -1;
  root.classList.toggle('slide', !!slide);
  if (path.length) {
    const back = row({ label: titleOf(), back: true }, () => { path.pop(); render(true); });
    back.classList.add('back');
    root.append(back, Object.assign(document.createElement('div'), { className: 'sep' }));
  }
  for (const it of level()) {
    if (it.sep) { root.append(Object.assign(document.createElement('div'), { className: 'sep' })); continue; }
    if (it.header) {
      const hd = document.createElement('div'); hd.className = 'head';
      const img = document.createElement('img'); img.src = 'app://pofuduk/assets/icons/icon-64.png'; img.alt = '';
      const tx = document.createElement('div'); const t = document.createElement('div'); t.className = 't'; t.textContent = it.label;
      tx.append(t); if (it.hint) { const s = document.createElement('div'); s.className = 's'; s.textContent = it.hint; tx.append(s); }
      hd.append(img, tx); root.append(hd); continue;
    }
    root.append(row(it, () => choose(it)));
  }
  requestAnimationFrame(() => {
    const r = root.getBoundingClientRect();
    api.invoke('menu:size', { w: r.width + 20, h: r.height + 20 });
  });
}

function row(it, onClick) {
  const r = document.createElement('div');
  r.className = `it${it.disabled ? ' dis' : ''}${it.danger ? ' danger' : ''}`;
  r.setAttribute('role', it.checked != null ? 'menuitemcheckbox' : 'menuitem');
  const ic = document.createElement('span'); ic.className = 'ic'; ic.innerHTML = it.back ? CHEV_L : (ICONS[it.icon] || '');
  const lb = document.createElement('span'); lb.className = 'lb'; lb.textContent = it.label;
  r.append(ic, lb);
  if (it.hint && !it.back) { const hn = document.createElement('span'); hn.className = 'hn'; hn.textContent = it.hint; r.append(hn); }
  if (it.checked != null) { const sw = document.createElement('span'); sw.className = `sw${it.checked ? ' on' : ''}`; r.append(sw); r.setAttribute('aria-checked', it.checked); }
  if (it.sub) { const go = document.createElement('span'); go.className = 'go'; go.innerHTML = CHEV_R; r.append(go); }
  const idx = rows.length; rows.push({ el: r, it, onClick });
  r.addEventListener('mousemove', () => setActive(idx));
  r.addEventListener('click', () => { if (!it.disabled) onClick(); });
  return r;
}
function setActive(i) {
  if (!rows.length) return;
  i = (i + rows.length) % rows.length;
  rows[active]?.el.classList.remove('act'); rows[i].el.classList.add('act'); active = i;
}
async function choose(it) {
  if (it.disabled) return;
  if (it.sub) { path.push(level().indexOf(it)); render(true); return; }
  const next = await api.invoke('menu:pick', it.id);
  if (Array.isArray(next)) { model = next; const keep = active; render(false); setActive(keep); }
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setActive(active < 0 ? 0 : active + (e.key === 'ArrowDown' ? 1 : -1)); return; }
  if ((e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowRight') && active >= 0) {
    e.preventDefault(); const r = rows[active];
    if (e.key === 'ArrowRight' && !r.it.sub) return;
    r.onClick(); return;
  }
  if (e.key === 'ArrowLeft' && path.length) { path.pop(); render(true); return; }
  if (e.key === 'Escape') { if (path.length) { path.pop(); render(true); } else api.invoke('menu:close'); }
});
document.addEventListener('contextmenu', (e) => e.preventDefault());

api.invoke('menu:model').then((m) => { model = Array.isArray(m) ? m : []; render(false); });
