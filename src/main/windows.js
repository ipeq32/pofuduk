// Windows: the pet (unmanaged, never takes focus), chat, settings and the drop-down banner.
// Also moves the pet: drag, gravity drop and walking.
const { BrowserWindow, screen } = require('electron');
const path = require('path');

const PRELOAD = path.join(__dirname, '..', 'preload', 'preload.js');
const URL = (p) => `app://pofuduk/ui/${p}`;
const BASE_W = 270, BASE_H = 380;

function secureWebPrefs(extra = {}) {
  return { preload: PRELOAD, contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, spellcheck: false, ...extra };
}

function lockDown(win) {
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('app://pofuduk/')) e.preventDefault(); });
}

class Windows {
  constructor({ settings, onPetReady }) {
    this.settings = settings;
    this.pet = null; this.chat = null; this.settingsWin = null; this.banner = null;
    this.drag = null; this.walk = null; this.fall = null;
    this.onPetReady = onPetReady;
  }

  petSize() {
    const k = Math.max(0.6, Math.min(2, this.settings.get().general.scale || 1));
    return { w: Math.round(BASE_W * k), h: Math.round(BASE_H * k) };
  }

  allBounds() {
    const ds = screen.getAllDisplays();
    const xs = ds.flatMap(d => [d.bounds.x, d.bounds.x + d.bounds.width]);
    const ys = ds.flatMap(d => [d.bounds.y, d.bounds.y + d.bounds.height]);
    return { x: Math.min(...xs), y: Math.min(...ys), r: Math.max(...xs), b: Math.max(...ys) };
  }

  displayOfPet() {
    const [x, y] = this.pet.getPosition(); const { w, h } = this.petSize();
    return screen.getDisplayNearestPoint({ x: x + Math.round(w / 2), y: y + Math.round(h / 2) });
  }

  createPet() {
    const { w, h } = this.petSize();
    const s = this.settings.get();
    let { x, y } = s.pet;
    const primary = screen.getPrimaryDisplay().workArea;
    const valid = Number.isFinite(x) && Number.isFinite(y) && screen.getAllDisplays().some(d => x + w / 2 >= d.bounds.x && x + w / 2 <= d.bounds.x + d.bounds.width && y + h / 2 >= d.bounds.y && y + h / 2 <= d.bounds.y + d.bounds.height);
    if (!valid) { x = primary.x + primary.width - w - 80; y = primary.y + primary.height - h; }
    this.pet = new BrowserWindow({
      width: w, height: h, x, y,
      transparent: true, frame: false, resizable: false, movable: true, hasShadow: false,
      alwaysOnTop: s.general.alwaysOnTop, skipTaskbar: true, focusable: false, show: false,
      backgroundColor: '#00000000', title: s.general.name,
      webPreferences: secureWebPrefs({ backgroundThrottling: false }),
    });
    lockDown(this.pet);
    this.pet.loadURL(URL('pet/index.html'));
    this.pet.once('ready-to-show', () => { this.pet.showInactive(); this.onPetReady?.(); });
    this.pet.on('closed', () => { this.pet = null; });
    // backgroundThrottling is off (so timers keep running while unfocused), which also means
    // the page never sees itself as hidden: tell it to stop drawing while the window is hidden.
    this.pet.on('hide', () => this.pet?.webContents.send('pet:command', { type: 'pause', on: true }));
    this.pet.on('show', () => this.pet?.webContents.send('pet:command', { type: 'pause', on: false }));
    return this.pet;
  }

  resizePet() {
    if (!this.pet) return;
    const { w, h } = this.petSize();
    const [x, y] = this.pet.getPosition(); const [ow, oh] = this.pet.getSize();
    this.pet.setBounds({ x: x + Math.round((ow - w) / 2), y: y + (oh - h), width: w, height: h });
  }

  setPetPos(x, y) {
    if (!this.pet) return;
    const { w, h } = this.petSize(); const b = this.allBounds();
    const nx = Math.round(Math.min(Math.max(x, b.x - w * 0.4), b.r - w * 0.6));
    const ny = Math.round(Math.min(Math.max(y, b.y - h * 0.3), b.b - h * 0.75));
    if (process.env.POFUDUK_TRACE) console.log('[pos]', Math.round(x), Math.round(y), '->', nx, ny, (new Error().stack.split('\n')[2] || '').trim());
    this.pet.setPosition(nx, ny);
  }

  savePetPos() {
    if (!this.pet) return;
    const [x, y] = this.pet.getPosition();
    this.settings.set({ pet: { x, y } });
  }

  // ---- drag / gravity ------------------------------------------------------------
  dragStart(offX, offY) { this.stopWalk(); this.stopFall(); this.drag = { offX, offY }; }
  dragMove(sx, sy) { if (this.drag) this.setPetPos(sx - this.drag.offX, sy - this.drag.offY); }
  dragEnd(vx = 0) {
    this.drag = null;
    if (this.settings.get().behavior.gravity) this.dropToGround(vx); else this.savePetPos();
  }
  stopFall() { if (this.fall) { clearInterval(this.fall); this.fall = null; } }

  groundY() {
    const d = this.displayOfPet().workArea; const { h } = this.petSize();
    return d.y + d.height - h;
  }

  dropToGround(vx = 0) {
    this.stopFall();
    let [x, y] = this.pet.getPosition(); let vy = 0; let bounced = false;
    vx = Math.max(-40, Math.min(40, vx));
    const ground = this.groundY();
    if (y >= ground - 2) { this.savePetPos(); this.pet?.webContents.send('pet:event', { type: 'land', hard: false }); return; }
    this.fall = setInterval(() => {
      vy += 2.2; y += vy; x += vx; vx *= 0.92;
      if (y >= ground) {
        y = ground;
        if (!bounced && vy > 12) { vy = -vy * 0.28; bounced = true; this.pet?.webContents.send('pet:event', { type: 'land', hard: true }); }
        else { this.stopFall(); this.setPetPos(x, y); this.savePetPos(); this.pet?.webContents.send('pet:event', { type: 'land', hard: false }); return; }
      }
      this.setPetPos(x, y);
    }, 16);
  }

  // ---- walking -------------------------------------------------------------------
  walkTo(dir, distance, explicit = false) {
    if (!this.pet || this.drag) return;
    if (!explicit && this.chat?.isVisible()) { this.pet.webContents.send('pet:event', { type: 'walk', walking: false }); return; }
    this.stopWalk();
    const s = this.settings.get().behavior;
    const wa = this.displayOfPet().workArea; const { w, h } = this.petSize();
    let [x, y] = this.pet.getPosition();
    let tx = x + dir * distance, ty = y;
    if (s.wanderArea === 'anywhere' && Math.random() < 0.5) ty = wa.y + Math.random() * (wa.height - h);
    tx = Math.max(wa.x, Math.min(wa.x + wa.width - w, tx));
    ty = Math.max(wa.y, Math.min(wa.y + wa.height - h, ty));
    const dist = Math.hypot(tx - x, ty - y);
    if (dist < 20) { this.pet.webContents.send('pet:event', { type: 'walk', walking: false }); return; }
    const speed = 75 / 30; const steps = Math.ceil(dist / speed); let i = 0;
    const sx = x, sy = y;
    this.pet.webContents.send('pet:event', { type: 'walk', walking: true, dir: tx >= x ? 1 : -1 });
    this.walk = setInterval(() => {
      i++;
      const t = i / steps;
      this.setPetPos(sx + (tx - sx) * t, sy + (ty - sy) * t);
      if (i >= steps) this.stopWalk(true);
    }, 33);
  }
  stopWalk(arrived = false) {
    if (!this.walk) return;
    clearInterval(this.walk); this.walk = null;
    this.savePetPos();
    this.pet?.webContents.send('pet:event', { type: 'walk', walking: false, arrived });
  }

  // ---- chat ----------------------------------------------------------------------
  chatBounds() {
    const W = 430, H = 640;
    if (!this.pet) return { width: W, height: H };
    const [px, py] = this.pet.getPosition(); const { w, h } = this.petSize();
    const wa = this.displayOfPet().workArea;
    let x = px + w - 10 + W <= wa.x + wa.width ? px + w - 10 : px - W + 10;
    x = Math.max(wa.x + 8, Math.min(wa.x + wa.width - W - 8, x));
    const y = Math.max(wa.y + 8, Math.min(wa.y + wa.height - H - 8, py + h - H));
    return { x: Math.round(x), y: Math.round(y), width: W, height: H };
  }

  openChat({ focus = true } = {}) {
    if (this.chat) {
      if (!this.chat.isVisible()) this.chat.setBounds(this.chatBounds());
      this.chat.show(); if (focus) this.chat.focus();
      return this.chat;
    }
    const b = this.chatBounds();
    this.chat = new BrowserWindow({
      ...b, minWidth: 360, minHeight: 420, frame: false, transparent: true, resizable: true, show: false,
      backgroundColor: '#00000000', title: `${this.settings.get().general.name} — Sohbet`, skipTaskbar: false,
      alwaysOnTop: !!this.settings.get().pet.chatPinned, icon: this.iconPath,
      webPreferences: secureWebPrefs(),
    });
    lockDown(this.chat);
    this.chat.loadURL(URL('chat/index.html'));
    this.chat.once('ready-to-show', () => { this.chat.show(); if (focus) this.chat.focus(); });
    this.chat.on('closed', () => { this.chat = null; });
    return this.chat;
  }
  toggleChat() { if (this.chat?.isVisible() && this.chat.isFocused()) this.chat.close(); else this.openChat(); }
  chatIsActive() { return !!(this.chat && this.chat.isVisible() && this.chat.isFocused()); }

  // ---- settings --------------------------------------------------------------------
  openSettings(tab) {
    if (this.settingsWin) { this.settingsWin.show(); this.settingsWin.focus(); if (tab) this.settingsWin.webContents.send('settings:tab', tab); return; }
    const wa = screen.getPrimaryDisplay().workArea;
    this.settingsWin = new BrowserWindow({
      width: 900, height: 660, x: wa.x + Math.round((wa.width - 900) / 2), y: wa.y + Math.round((wa.height - 660) / 2),
      minWidth: 760, minHeight: 520, frame: false, transparent: true, show: false, backgroundColor: '#00000000',
      title: `${this.settings.get().general.name} — Ayarlar`, icon: this.iconPath, webPreferences: secureWebPrefs(),
    });
    lockDown(this.settingsWin);
    this.settingsWin.loadURL(URL('settings/index.html') + (tab ? `#${tab}` : ''));
    this.settingsWin.once('ready-to-show', () => { this.settingsWin.show(); this.settingsWin.focus(); });
    this.settingsWin.on('closed', () => { this.settingsWin = null; });
  }

  // ---- banner ----------------------------------------------------------------------
  showBanner(payload) {
    const d = this.pet ? this.displayOfPet() : screen.getPrimaryDisplay();
    const W = 580, H = 190;
    const bounds = { x: d.workArea.x + Math.round((d.workArea.width - W) / 2), y: d.workArea.y, width: W, height: H };
    const send = () => this.banner.webContents.send('banner:show', payload);
    if (this.banner) { this.banner.setBounds(bounds); this.banner.showInactive(); send(); return; }
    this.banner = new BrowserWindow({
      ...bounds, transparent: true, frame: false, resizable: false, hasShadow: false, alwaysOnTop: true,
      skipTaskbar: true, focusable: false, show: false, backgroundColor: '#00000000', webPreferences: secureWebPrefs(),
    });
    lockDown(this.banner);
    this.banner.loadURL(URL('banner/index.html'));
    this.banner.once('ready-to-show', () => { this.banner.showInactive(); send(); });
    this.banner.on('closed', () => { this.banner = null; });
  }
  hideBanner() { this.banner?.hide(); }

  broadcast(channel, payload) {
    for (const w of [this.pet, this.chat, this.settingsWin, this.banner]) if (w && !w.isDestroyed()) w.webContents.send(channel, payload);
  }

  kindOf(webContents) {
    if (this.pet?.webContents === webContents) return 'pet';
    if (this.chat?.webContents === webContents) return 'chat';
    if (this.settingsWin?.webContents === webContents) return 'settings';
    if (this.banner?.webContents === webContents) return 'banner';
    return null;
  }
}

module.exports = { Windows };
