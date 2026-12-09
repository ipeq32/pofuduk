// Pofuduk's own pop-up menus (the panda's right-click menu and the tray menu), drawn by the app
// in a small frameless window instead of the OS menu. Items:
//   { label, icon?, click?, checked?, disabled?, sub?: [items], keepOpen? } | { type: 'separator' }
//   | { type: 'header', label, sub? }
// A checkbox (checked: bool) toggles in place and the menu stays open; anything else closes it.
// The window is made on demand and destroyed when the menu closes: no idle renderer stays behind.
const { BrowserWindow, screen } = require('electron');

class PopupMenu {
  constructor({ url, webPrefs, lockDown }) {
    this.url = url; this.webPrefs = webPrefs; this.lockDown = lockDown;
    this.win = null; this.build = null; this.actions = new Map(); this.at = null; this.shownAt = 0;
  }

  /** build: () => items, rebuilt after a checkbox toggles. at: {x, y} in screen DIP, the
   *  menu's top-left corner unless it would leave the screen; anchor: a rect to sit beside. */
  show(build, at) {
    this.close();
    this.build = build; this.at = at;
    const d = screen.getDisplayNearestPoint({ x: Math.round(at.x), y: Math.round(at.y) });
    this.win = new BrowserWindow({
      x: Math.round(at.x), y: Math.round(at.y), width: 240, height: 120, show: false, frame: false,
      transparent: true, backgroundColor: '#00000000', resizable: false, movable: false, minimizable: false,
      maximizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, hasShadow: false,
      focusable: true, webPreferences: this.webPrefs(),
    });
    this.win.setAlwaysOnTop(true, 'pop-up-menu');
    this.win.setVisibleOnAllWorkspaces?.(true, { skipTransformProcessType: true });
    this.lockDown(this.win);
    this.display = d;
    // events of a menu that was already replaced by a newer one must not touch the new one
    const w = this.win;
    w.on('blur', () => { if (this.win === w && Date.now() - this.shownAt > 250) this.close(); });
    w.on('closed', () => { if (this.win === w) { this.win = null; clearInterval(this.watch); } });
    w.loadURL(this.url);
    // If the window manager doesn't hand the menu the focus (no blur will come), close it once
    // the pointer has been away from it for a while.
    let away = 0;
    clearInterval(this.watch);
    this.watch = setInterval(() => {
      if (!this.win?.isVisible()) return;
      if (this.win.isFocused()) { away = 0; return; }
      const p = screen.getCursorScreenPoint(), b = this.win.getBounds();
      const inside = p.x >= b.x - 12 && p.x <= b.x + b.width + 12 && p.y >= b.y - 12 && p.y <= b.y + b.height + 12;
      away = inside ? 0 : away + 1;
      if (away >= 12) this.close();                       // ~3 s away
    }, 250);
  }

  model() {
    this.actions.clear();
    let n = 0;
    const walk = (items) => (items || []).filter(Boolean).map((it) => {
      if (it.type === 'separator') return { sep: true };
      const id = `i${n++}`;
      if (it.click) this.actions.set(id, it);
      return {
        id, label: String(it.label || ''), icon: it.icon || null, header: it.type === 'header',
        checked: typeof it.checked === 'boolean' ? it.checked : null, disabled: !!it.disabled,
        danger: !!it.danger, hint: it.hint || null, sub: it.sub ? walk(it.sub) : null,
      };
    });
    return walk(this.build ? this.build() : []);
  }

  /** The page measured itself: size the window and keep it on screen. */
  size({ w, h }) {
    if (!this.win) return;
    w = Math.max(120, Math.min(420, Math.ceil(w))); h = Math.max(40, Math.min(720, Math.ceil(h)));
    const wa = this.display.workArea, a = this.at;
    // center: 'x' centres the menu across a.x (a tray icon on a top or bottom panel), 'y' along a.y
    let x = Math.round(a.center === 'x' ? a.x - w / 2 : a.x), y = Math.round(a.center === 'y' ? a.y - h / 2 : a.y);
    if (a.center !== 'x' && x + w > wa.x + wa.width) x = Math.round((a.anchor ? a.anchor.x + a.anchor.width : a.x) - w);
    if (a.center !== 'y' && y + h > wa.y + wa.height) y = Math.round((a.anchor ? a.anchor.y : a.y) - h);
    x = Math.max(wa.x, Math.min(x, wa.x + wa.width - w)); y = Math.max(wa.y, Math.min(y, wa.y + wa.height - h));
    this.win.setBounds({ x, y, width: w, height: h });
    if (!this.win.isVisible()) { this.shownAt = Date.now(); this.win.show(); this.win.focus(); }
  }

  pick(id) {
    const it = this.actions.get(id);
    if (!it || it.disabled) return null;
    const keep = typeof it.checked === 'boolean' || it.keepOpen;
    try { it.click(it.checked != null ? !it.checked : undefined); } catch (e) { console.error('[menu]', e); }
    if (keep) return this.model();
    this.close();
    return null;
  }

  close() {
    clearInterval(this.watch);
    const w = this.win; this.win = null;
    if (w && !w.isDestroyed()) w.destroy();
  }

  owns(webContents) { return !!this.win && this.win.webContents === webContents; }
}

module.exports = { PopupMenu };
