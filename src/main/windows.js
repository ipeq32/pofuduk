// Windows: the pet (unmanaged, never takes focus), chat, settings and the drop-down banner.
// Also moves the pet: drag, gravity drop and walking.
const { BrowserWindow, screen, nativeTheme } = require('electron');
const path = require('path');
const { IS_LINUX, IS_WIN, IS_MAC } = require('./platform');
const { PopupMenu } = require('./menu');
const { Desk } = require('./desk');
const { X11Input, xidOf, SK_BOUNDING, SK_INPUT } = require('./x11input');
const { seatsFrom, seatAt, seatCrossed, displayAt } = require('./desk/seats');

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const SEAT_CHECK_MS = 1500;
// Climbing onto a high window: the jump falls short, the paws catch the edge and the panda hangs
// there, scrambling, then pulls itself up (now and then it slips and drops). HANG_DROP: how far
// below its sitting place the body hangs, at scale 1: the raised paws (short arms: they reach the
// chin) are then on the edge, the head peeking over it.
const CLIMB_CHANCE = 0.7, SLIP_CHANCE = 0.18, HANG_DROP = 100, PULL_MS = 750;
const CLIMB_TEST = process.env.POFUDUK_CLIMB || '';   // tests only: 'climb' always climbs, 'slip' always slips

const PRELOAD = path.join(__dirname, '..', 'preload', 'preload.js');
const URL = (p) => `app://pofuduk/ui/${p}`;
// The pet window is a transparent stage: the panda is drawn in a fixed "body" rect
// (BODY_W x BODY_H) and the margins around it hold the speech bubble and particles, so
// nothing gets clipped while the drawing cost stays that of the body. The body's lower
// GROUND px hang below the ground line, so paws, props and dangling legs are not cut off.
// Keep these in sync with src/renderer/pet/main.js.
const BODY_W = 310, BODY_H = 380, PAD_X = 100, PAD_T = 70, GROUND = 46;

function secureWebPrefs(extra = {}) {
  return { preload: PRELOAD, contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, spellcheck: false, ...extra };
}

// Frameless windows with a drawn shadow need transparency. Windows does not resize transparent
// windows reliably, so there they are opaque (the page drops its shadow margin, see theme.css).
function frameOpts() {
  if (!IS_WIN) return { transparent: true, backgroundColor: '#00000000' };
  return { transparent: false, backgroundColor: nativeTheme.shouldUseDarkColors ? '#1c1b21' : '#fffaf3', roundedCorners: true };
}

function lockDown(win) {
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('app://pofuduk/')) e.preventDefault(); });
}

class Windows {
  constructor({ settings, onPetReady }) {
    this.settings = settings;
    this.pet = null; this.chat = null; this.settingsWin = null; this.banner = null;
    this.menu = new PopupMenu({ url: URL('menu/index.html'), webPrefs: () => secureWebPrefs(), lockDown });
    this.drag = null; this.walk = null; this.fall = null; this.leap = null;
    // sitting on another window's top edge: { id, y, winX, range }; see seats()
    this.seat = null; this.seatTimer = null; this.seatChecking = false;
    this.desk = new Desk({ log: (...a) => { if (process.env.POFUDUK_TRACE) console.log(...a); } });
    this.onPetReady = onPetReady;
  }

  layout(k = Math.max(0.6, Math.min(2, this.settings.get().general.scale || 1))) {
    const bw = Math.round(BODY_W * k), bh = Math.round(BODY_H * k), px = Math.round(PAD_X * k), pt = Math.round(PAD_T * k);
    return { k, bw, bh, px, pt, gp: Math.round(GROUND * k), ww: bw + 2 * px, wh: bh + pt };
  }
  // size of the panda's body rect; positions passed around below are body positions
  petSize() { const L = this.layout(); return { w: L.bw, h: L.bh }; }
  bodyPos() {
    const [x, y] = this.pet.getPosition(); const L = this.layout();
    return [x + L.px, y + L.pt];
  }

  allBounds() {
    const ds = screen.getAllDisplays();
    const xs = ds.flatMap(d => [d.bounds.x, d.bounds.x + d.bounds.width]);
    const ys = ds.flatMap(d => [d.bounds.y, d.bounds.y + d.bounds.height]);
    return { x: Math.min(...xs), y: Math.min(...ys), r: Math.max(...xs), b: Math.max(...ys) };
  }

  displayOfPet() {
    const [x, y] = this.bodyPos(); const { w, h } = this.petSize();
    return screen.getDisplayNearestPoint({ x: x + Math.round(w / 2), y: y + Math.round(h / 2) });
  }

  createPet() {
    const L = this.layout(); const w = L.bw, h = L.bh;
    const s = this.settings.get();
    let { x, y } = s.pet; // body position
    const valid = Number.isFinite(x) && Number.isFinite(y) && screen.getAllDisplays().some(d => x + w / 2 >= d.bounds.x && x + w / 2 <= d.bounds.x + d.bounds.width && y + h / 2 >= d.bounds.y && y + h / 2 <= d.bounds.y + d.bounds.height);
    if (!valid) [x, y] = this.homePos();
    this.pet = new BrowserWindow({
      width: L.ww, height: L.wh, x: x - L.px, y: y - L.pt,
      transparent: true, frame: false, resizable: false, movable: true, hasShadow: false,
      alwaysOnTop: s.general.alwaysOnTop, skipTaskbar: true, focusable: false, show: false,
      backgroundColor: '#00000000', title: s.general.name,
      ...(IS_WIN ? { type: 'toolbar' } : {}),          // not in Alt+Tab
      ...(IS_MAC ? { acceptFirstMouse: true } : {}),   // a click on the panda works without activating the app first
      // macOS keeps a window's top edge below the menu bar unless this is on (a frameless window then
      // goes where it is put: Electron's constrainFrameRect). The window has room above the panda for
      // its sign, so the panda stopped well below the top of the screen when dragged up.
      ...(IS_MAC ? { enableLargerThanScreen: true } : {}),
      webPreferences: secureWebPrefs({ backgroundThrottling: false }),
    });
    lockDown(this.pet);
    this.setPetOnTop(s.general.alwaysOnTop);
    // Linux/X11 cuts the window to the panda's shape (pet:shape). Windows and macOS have no
    // such shape: the window lets clicks through and still gets mouse moves, and the page says
    // when the pointer is over the panda (pet:hit).
    if (!IS_LINUX) { this.petInteractive = false; this.pet.setIgnoreMouseEvents(true, { forward: true }); }
    // on every Space; skipTransformProcessType keeps the Dock icon (and Dock clicks) as they are
    if (IS_MAC) { try { this.pet.setVisibleOnAllWorkspaces(true, { skipTransformProcessType: true }); } catch {} }
    this.pet.loadURL(URL('pet/index.html'));
    this.pet.once('ready-to-show', () => { this.pet.showInactive(); this.sendViewport(true); this.onPetReady?.(); setTimeout(() => this.reseat(), 1500); });
    this.pet.on('closed', () => { this.pet = null; });
    this.pet.webContents.on('did-finish-load', () => this.sendViewport(true)); // also after a reload
    // Linux/X11: after every move and resize Chromium sets the window's input shape back to the
    // whole window (its own input region, sent with each bounds change), so the empty space
    // around the panda took clicks while it walked, and after it stopped until its drawing
    // changed. The panda's shape goes back right after (a timer: inside the event is too early).
    if (IS_LINUX) for (const ev of ['move', 'resize']) this.pet.on(ev, () => this.restoreInput());
    // backgroundThrottling is off (so timers keep running while unfocused), which also means
    // the page never sees itself as hidden: tell it to stop drawing while the window is hidden.
    this.pet.on('hide', () => this.pet?.webContents.send('pet:command', { type: 'pause', on: true }));
    this.pet.on('show', () => this.pet?.webContents.send('pet:command', { type: 'pause', on: false }));
    return this.pet;
  }

  // Linux/X11: clicks land only on what the panda drew (see updateInputMask in the pet page).
  // rects in the page's CSS px; dpr: X pixels per CSS px. false: not possible here, the window
  // keeps taking clicks in its whole shape box.
  async setPetInput({ rects, dpr } = {}) {
    if (!IS_LINUX || !this.pet) return this.x11 !== false;
    const out = await this.setInputShape(this.pet, rects, dpr);
    if (out) this.inputRects = out;
    return this.x11 !== false;
  }

  restoreInput() {
    if (!this.x11 || !this.inputRects) return;
    if (!this.inputTimer) this.inputTimer = setTimeout(() => { this.inputTimer = null; this.sendInput(); }, 0);
    // once the window has stopped: if X still has the whole window, Chromium's reset came last
    clearTimeout(this.inputCheck);
    this.inputCheck = setTimeout(async () => {
      const win = this.pet;
      if (!win || win.isDestroyed() || !this.x11 || !this.inputRects) return;
      const got = await this.x11.getShape(xidOf(win), SK_INPUT).catch(() => null), mine = this.inputRects[0];
      if (got?.length === 1 && got[0][0] === 0 && got[0][1] === 0 && !(mine && mine[0] === 0 && mine[1] === 0)) this.sendInput();
    }, 300);
  }
  sendInput() {
    const win = this.pet;
    if (win && !win.isDestroyed() && this.x11 && this.inputRects) this.x11.setInputShape(xidOf(win), this.inputRects).catch(() => {});
  }

  // Linux/X11: an input shape for win from rects in its page's CSS px (dpr: X pixels per CSS px).
  // Returns the rects sent in X pixels, or null when X11 input shapes are not possible here.
  async setInputShape(win, rects, dpr) {
    if (!IS_LINUX || !win || win.isDestroyed() || this.x11 === false || !Array.isArray(rects) || rects.length > 2000) return null;
    if (!this.x11) {
      const x = new X11Input({ log: (...a) => { if (process.env.POFUDUK_DEBUG) console.log(...a); } });
      try { await x.connect(); this.x11 = x; } catch { this.x11 = false; return null; }
    }
    const k = clamp(Number(dpr) || 1, 0.5, 4), [ww, wh] = win.getSize(), W = Math.round(ww * k), H = Math.round(wh * k);
    const out = [];
    for (const r of rects) {
      if (!Array.isArray(r) || r.length !== 4 || !r.every(Number.isFinite)) continue;
      const x = clamp(Math.floor(r[0] * k), 0, W), y = clamp(Math.floor(r[1] * k), 0, H);
      const w = clamp(Math.ceil((r[0] + r[2]) * k), 0, W) - x, h = clamp(Math.ceil((r[1] + r[3]) * k), 0, H) - y;
      if (w > 0 && h > 0) out.push([x, y, w, h]);
    }
    try { await this.x11.setInputShape(xidOf(win), out); return out; }
    catch (e) { if (process.env.POFUDUK_DEBUG) console.log('[x11]', e.message); return out; }
  }
  // tests: the window's X shapes as the server has them
  async petShapes() {
    if (!this.x11 || !this.pet) return null;
    const xid = xidOf(this.pet);
    return { input: await this.x11.getShape(xid, SK_INPUT), bounding: await this.x11.getShape(xid, SK_BOUNDING), sent: this.inputRects || [] };
  }

  setPetInteractive(on) {
    if (IS_LINUX || !this.pet || this.petInteractive === on) return;
    this.petInteractive = on;
    this.pet.setIgnoreMouseEvents(!on, { forward: true });
  }

  homePos() {
    const wa = screen.getPrimaryDisplay().workArea; const L = this.layout();
    return [wa.x + wa.width - L.bw - 60, wa.y + wa.height - L.bh + L.gp];
  }

  resizePet() {
    if (!this.pet) return;
    // keep the panda's feet where they are: old layout from the current window width
    const [wx, wy] = this.pet.getPosition(); const [ow] = this.pet.getSize();
    const O = this.layout(ow / (BODY_W + 2 * PAD_X)), L = this.layout();
    const cx = wx + O.px + O.bw / 2, ground = wy + O.pt + O.bh - O.gp;
    this.pet.setBounds({ x: Math.round(cx - L.bw / 2 - L.px), y: Math.round(ground + L.gp - L.bh - L.pt), width: L.ww, height: L.wh });
    this.sendViewport(true);
  }

  // Windows puts an always-on-top window of the default level ("floating") behind the taskbar,
  // and the taskbar keeps itself above it: the legs the panda dangles over the taskbar's edge
  // disappeared behind it. From "pop-up-menu" up the window stays above the taskbar (Electron's
  // documented rule; the right-click menu uses the same level). macOS keeps the default: there
  // the level decides about the Dock, and that is untested.
  setPetOnTop(on) {
    if (!this.pet) return;
    if (IS_WIN && on) this.pet.setAlwaysOnTop(true, 'pop-up-menu');
    else this.pet.setAlwaysOnTop(!!on);
  }

  // x, y: body position (top-left of the panda's drawing rect)
  setPetPos(x, y) {
    if (!this.pet) return;
    const L = this.layout(); const w = L.bw, h = L.bh; const b = this.allBounds();
    const nx = Math.round(Math.min(Math.max(x, b.x - w * 0.4), b.r - w * 0.6));
    const ny = Math.round(Math.min(Math.max(y, b.y - h * 0.3), b.b - h + L.gp));
    if (process.env.POFUDUK_TRACE) console.log('[pos]', Math.round(x), Math.round(y), '->', nx, ny, (new Error().stack.split('\n')[2] || '').trim());
    this.pet.setPosition(nx - L.px, ny - L.pt);
    this.sendViewport();
  }

  // The part of the pet window that is on screen, in window coordinates: the bubble and
  // particles stay inside it when the panda stands at a screen edge.
  sendViewport(force = false) {
    if (!this.pet) return;
    const [wx, wy] = this.pet.getPosition(); const [ww, wh] = this.pet.getSize();
    const disp = this.displayOfPet(), d = disp.bounds, wa = disp.workArea;
    const v = { l: Math.max(0, d.x - wx), t: Math.max(0, d.y - wy), r: Math.min(ww, d.x + d.width - wx), b: Math.min(wh, d.y + d.height - wy) };
    // standing on top of a bottom panel (taskbar) or on another window's top edge: Pofuduk may
    // sit on that edge, legs dangling
    const onGround = Math.abs(this.bodyPos()[1] - this.groundY()) <= 3;
    v.seat = this.seat && onGround ? 'window' : !this.seat && onGround && d.y + d.height - (wa.y + wa.height) >= 20 ? 'panel' : null;
    v.ledge = !!v.seat;
    const key = `${v.l},${v.t},${v.r},${v.b},${v.seat}`;
    if (!force && key === this._viewKey) return;
    this._viewKey = key;
    this.pet.webContents.send('pet:event', { type: 'viewport', ...v });
  }

  savePetPos() {
    if (!this.pet) return;
    const [x, y] = this.bodyPos();
    this.settings.set({ pet: { x, y } });
  }

  // ---- drag / gravity ------------------------------------------------------------
  // offX/offY: pointer position inside the window when the drag started
  dragStart(offX, offY) {
    this.stopWalk(); this.stopFall(); this.stopLeap(); this.leaveSeat();
    const L = this.layout(); this.drag = { offX: offX - L.px, offY: offY - L.pt };
    // ask where the windows are now, so the answer is there when the panda is let go
    this.seatsAhead = this.seatsEnabled() ? this.seats(0) : null;
  }
  dragMove(sx, sy) { if (this.drag) this.setPetPos(sx - this.drag.offX, sy - this.drag.offY); }
  async dragEnd(vx = 0) {
    this.drag = null;
    const ahead = this.seatsAhead; this.seatsAhead = null;
    if (this.settings.get().behavior.gravity) { this.dropToGround(vx, ahead); return; }
    // no gravity: put down close to a window's top edge, it sits there
    const seats = await this.seatsQuick(ahead);
    if (this.drag || this.fall || this.leap) return;
    const L = this.layout(); const [x, y] = this.bodyPos();
    const hit = seatAt(seats, x + L.bw / 2, y + L.bh - L.gp, { dy: Math.round(28 * L.k) });
    if (hit) this.sitOn(hit.seat, clamp(x + L.bw / 2, hit.range[0], hit.range[1]), true);
    else this.savePetPos();
  }
  stopFall() { if (this.fall) { clearInterval(this.fall); this.fall = null; } this.fallToken = null; }

  // where the feet rest: the window edge the panda sits on, or the bottom of the work area
  groundY() {
    const L = this.layout();
    if (this.seat) return this.seat.y - L.bh + L.gp;
    const d = this.displayOfPet().workArea;
    return d.y + d.height - L.bh + L.gp;
  }

  async dropToGround(vx = 0, ahead = null) {
    this.stopFall(); this.stopLeap(); this.leaveSeat();
    const token = this.fallToken = {};
    const seats = await this.seatsQuick(ahead);
    if (this.fallToken !== token || this.drag || !this.pet) return;
    const L = this.layout();
    let [x, y] = this.bodyPos(); let vy = 0; let bounced = false;
    vx = clamp(vx, -40, 40);
    const ground = this.groundY(), feet = (by) => by + L.bh - L.gp;
    // already standing on a window's edge
    const on = seatAt(seats, x + L.bw / 2, feet(y));
    if (on) { this.sitOn(on.seat, x + L.bw / 2, false); this.savePetPos(); this.pet.webContents.send('pet:event', { type: 'land', hard: false }); return; }
    if (y >= ground - 2) { this.savePetPos(); this.pet.webContents.send('pet:event', { type: 'land', hard: false }); return; }
    this.fall = setInterval(() => {
      const before = feet(y);
      vy += 2.2; y += vy; x += vx; vx *= 0.92;
      // lands on the first window edge the feet pass through on the way down
      const s = vy > 0 && seatCrossed(seats, x + L.bw / 2, before + 0.5, feet(y));
      if (s) { this.stopFall(); this.sitOn(s, x + L.bw / 2, false); this.savePetPos(); this.pet?.webContents.send('pet:event', { type: 'land', hard: vy > 12, seat: true }); return; }
      if (y >= ground) {
        y = ground;
        if (!bounced && vy > 12) { vy = -vy * 0.28; bounced = true; this.pet?.webContents.send('pet:event', { type: 'land', hard: true }); }
        else { this.stopFall(); this.setPetPos(x, y); this.savePetPos(); this.pet?.webContents.send('pet:event', { type: 'land', hard: false }); return; }
      }
      this.setPetPos(x, y);
    }, 16);
  }

  // ---- other windows' top edges --------------------------------------------------
  seatsEnabled() { return this.settings.get().behavior.windowSeats !== false; }
  // null when the window list could not be read this time
  async seats(maxAge = 250) {
    if (!this.pet || !this.seatsEnabled()) return [];
    const list = await this.desk.windows({ maxAge, ownBounds: this.pet.getBounds() }).catch(() => null);
    if (!list || !this.pet) return null;
    const L = this.layout();
    return seatsFrom(list, screen.getAllDisplays(), { pw: Math.round(150 * L.k), ph: L.bh - L.gp });   // the panda is ~150 px wide   // the whole panda fits above the edge
  }
  // for a drop or a fall: no waiting on a slow list, the panda just falls past the windows
  async seatsQuick(pending = null, ms = 250) {
    const p = pending || this.seats(150);
    return (await Promise.race([p, new Promise(r => setTimeout(() => r(null), ms))])) || [];
  }
  sitOn(s, cx, announce = true) {
    const L = this.layout(); const r = s.ranges.find(q => cx >= q[0] - 1 && cx <= q[1] + 1) || s.ranges[0];
    this.seat = { id: s.id, y: s.y, winX: s.win.x, range: r };
    this.setPetPos(clamp(cx, r[0], r[1]) - L.bw / 2, s.y - L.bh + L.gp);
    this.sendViewport(true);
    if (announce) this.pet?.webContents.send('pet:event', { type: 'land', hard: false, seat: true });
    this.savePetPos();
    clearInterval(this.seatTimer);
    this.seatTimer = setInterval(() => this.checkSeat(), SEAT_CHECK_MS);
  }
  leaveSeat() {
    if (!this.seat && !this.seatTimer) return;
    this.seat = null; clearInterval(this.seatTimer); this.seatTimer = null;
    this.sendViewport(true);
  }
  // after a restart: back on the window it sat on, if that is still there
  async reseat() {
    if (!this.pet || this.seat || this.drag || this.walk || this.fall || this.leap) return;
    const L = this.layout(); const [x, y] = this.bodyPos();
    if (Math.abs(y - this.groundY()) <= 3) return;
    const seats = await this.seats(0);
    if (this.seat || this.drag || this.walk || this.fall || this.leap) return;
    const hit = seatAt(seats || [], x + L.bw / 2, y + L.bh - L.gp, { dy: 4 });
    if (hit) { this.sitOn(hit.seat, x + L.bw / 2, false); return; }
    // in mid-air with gravity on (the window it sat on has gone, or a copy that ran as a Wayland
    // window, which cannot learn its position, saved the top-left corner): down to the ground.
    // Not when the windows could not be read: it may be sitting on one.
    if (seats && this.settings.get().behavior.gravity) this.dropToGround(0, seats);
  }
  // while sitting: ride along when the window moves, jump down when it goes away or gets covered
  async checkSeat() {
    if (!this.seat || this.drag || this.leap || this.seatChecking || !this.pet?.isVisible()) return;
    this.seatChecking = true;
    try {
      const seats = await this.seats(0);
      if (!seats) return;                      // could not look this time: keep sitting, look again
      const cur = this.seat; if (!cur || this.drag || this.leap) return;
      const L = this.layout(); const [x] = this.bodyPos(); const cx = x + L.bw / 2;
      const s = seats.find(q => q.id === cur.id);
      const nx = s ? cx + (s.win.x - cur.winX) : cx;
      const r = s && s.ranges.find(q => nx >= q[0] - 2 && nx <= q[1] + 2);
      if (r) {
        const moved = s.y !== cur.y || s.win.x !== cur.winX;
        this.seat = { id: s.id, y: s.y, winX: s.win.x, range: r };
        if (moved) { this.stopWalk(); this.setPetPos(clamp(nx, r[0], r[1]) - L.bw / 2, s.y - L.bh + L.gp); this.savePetPos(); }
        return;
      }
      this.stopWalk();
      this.dropToGround(0);
    } finally { this.seatChecking = false; }
  }

  // jump onto a window edge by itself (explicit: asked to, e.g. "sit")
  async visitWindow(explicit = false) {
    if (!this.pet || this.drag || this.leap || this.fall || this.seat) return false;
    if (!explicit && this.chat?.isVisible()) return false;
    const seats = await Promise.race([this.seats(0), new Promise(r => setTimeout(() => r(null), 4000))]);
    if (!seats || !this.pet || this.drag || this.leap || this.fall || this.seat) return false;
    const L = this.layout(); const [x, y] = this.bodyPos(); const cx = x + L.bw / 2;
    const disp = this.displayOfPet();
    const near = seats.filter(s => displayAt([disp], s.win.x + s.win.w / 2, s.y + 1))
      .flatMap(s => s.ranges.map(r => ({ s, r, d: Math.abs(clamp(cx, r[0], r[1]) - cx) + Math.abs(s.y - (y + L.bh)) * 0.3 })))
      .filter(c => c.r[1] - c.r[0] >= 30);
    if (!near.length) return false;
    // a nearby window more often than a far one
    near.sort((a, b) => a.d - b.d);
    const c = near[Math.min(near.length - 1, Math.floor(Math.random() ** 2 * near.length))];
    const tcx = clamp(cx + (Math.random() - 0.5) * 160, c.r[0] + 10, c.r[1] - 10);
    this.leapTo(tcx, c.s.y, c.s, { sure: explicit });          // asked to sit: it may climb, never slip
    return true;
  }
  hopDown(dir = 0) {
    if (!this.seat || this.drag || this.leap) return false;
    const L = this.layout(); const [x] = this.bodyPos(); const cx = x + L.bw / 2;
    const wa = this.displayOfPet().workArea, r = this.seat.range;
    dir ||= cx - r[0] < r[1] - cx ? -1 : 1;
    this.stopWalk(); this.leaveSeat();
    const tcx = clamp(cx + dir * (80 + Math.random() * 120), wa.x + L.bw * 0.25, wa.x + wa.width - L.bw * 0.25);
    this.leapTo(tcx, wa.y + wa.height, null);
    return true;
  }
  // a jump along an arc, from where the panda is to centre x tcx with its feet at feetY; onto a
  // window well above it, most of the time a climb (see CLIMB_CHANCE)
  leapTo(tcx, feetY, seat, { climb, sure = false } = {}) {
    this.stopWalk(); this.stopFall(); this.stopLeap();
    const L = this.layout(); const [sx, sy] = this.bodyPos();
    const tx = tcx - L.bw / 2, ty = feetY - L.bh + L.gp;
    climb ??= !!seat && sy - ty > L.bh * 0.45 && (CLIMB_TEST !== '' || Math.random() < CLIMB_CHANCE);
    const hy = climb ? ty + Math.round(HANG_DROP * L.k) : ty;          // where the arc ends
    const dist = Math.hypot(tx - sx, hy - sy);
    const dur = clamp(420 + dist * 0.45, 520, 1250), lift = (climb ? 30 : 60) + Math.min(140, Math.abs(hy - sy) * 0.15) * L.k;
    const dir = tx >= sx ? 1 : -1;
    this.pet.webContents.send('pet:event', { type: 'leap', on: true, dir });
    const leap = this.leap = { timer: null };
    const send = (m) => this.pet?.webContents.send('pet:event', m);
    const arrive = () => {
      if (seat) this.sitOn(seat, tcx, true);
      else { this.setPetPos(tx, ty); this.savePetPos(); this.sendViewport(true); send({ type: 'land', hard: false }); }
    };
    const tween = (ms, step, done) => {
      const t0 = Date.now();
      leap.timer = setInterval(() => {
        const t = Math.min(1, (Date.now() - t0) / ms);
        step(t);
        if (t < 1) return;
        clearInterval(leap.timer); leap.timer = null;
        done();
      }, 16);
    };
    const hang = () => {
      send({ type: 'hang', on: true });
      leap.wait = setTimeout(() => {
        if (this.leap !== leap) return;
        if (!sure && (CLIMB_TEST === 'slip' || (CLIMB_TEST !== 'climb' && Math.random() < SLIP_CHANCE))) {                 // lost its grip: down it goes
          leap.timer = null; this.leap = null;
          send({ type: 'hang', on: false, slip: true });
          this.dropToGround(0);
          return;
        }
        send({ type: 'hang', on: true, pull: PULL_MS });
        tween(PULL_MS, (t) => {
          const e = t < 0.35 ? 0.25 * (t / 0.35) ** 2 : 0.25 + 0.75 * (1 - (1 - (t - 0.35) / 0.65) ** 2);   // a heave, then up
          this.setPetPos(tx, hy + (ty - hy) * e);
        }, () => { this.stopLeap(); arrive(); });
      }, 1100 + Math.random() * 1200);
    };
    leap.crouch = setTimeout(() => {
      if (this.leap !== leap) return;
      tween(dur, (t) => {
        const e = t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t);             // ease in-out sideways
        this.setPetPos(sx + (tx - sx) * e, sy + (hy - sy) * t - 4 * t * (1 - t) * (lift + Math.max(0, sy - hy) * 0.35));
      }, () => {
        if (climb) { this.setPetPos(tx, hy); hang(); return; }
        this.stopLeap(); arrive();
      });
    }, 260);
  }
  stopLeap() {
    if (!this.leap) return;
    clearTimeout(this.leap.crouch); clearTimeout(this.leap.wait); clearInterval(this.leap.timer); this.leap = null;
    this.pet?.webContents.send('pet:event', { type: 'leap', on: false });
  }

  // ---- walking -------------------------------------------------------------------
  walkTo(dir, distance, explicit = false) {
    if (!this.pet || this.drag || this.leap || this.fall) return;
    if (!explicit && this.chat?.isVisible()) { this.pet.webContents.send('pet:event', { type: 'walk', walking: false }); return; }
    this.stopWalk();
    const s = this.settings.get().behavior;
    const wa = this.displayOfPet().workArea; const { w, h } = this.petSize();
    let [x, y] = this.bodyPos(); const ground = this.groundY();
    let tx = x + dir * distance, ty = y, offEdge = false;
    if (this.seat) {
      // along the window's top edge; asked to go past its end, it hops down
      const r = this.seat.range; let tcx = tx + w / 2;
      if (tcx < r[0] || tcx > r[1]) { offEdge = explicit; tcx = clamp(tcx, r[0], r[1]); }   // on its own it stays, and leaves later
      tx = tcx - w / 2; ty = ground;
    } else {
      if (s.wanderArea === 'anywhere' && Math.random() < 0.5) ty = wa.y + Math.random() * (ground - wa.y);
      // the body rect is wider than the panda: let its empty sides go past the screen edge
      tx = Math.max(wa.x - w * 0.25, Math.min(wa.x + wa.width - w * 0.75, tx));
      ty = Math.max(wa.y, Math.min(ground, ty));
    }
    const dist = Math.hypot(tx - x, ty - y);
    if (dist < 20) { this.pet.webContents.send('pet:event', { type: 'walk', walking: false }); if (offEdge) this.hopDown(dir); return; }
    const speed = 75 / 30; const steps = Math.ceil(dist / speed); let i = 0;
    const sx = x, sy = y;
    this.pet.webContents.send('pet:event', { type: 'walk', walking: true, dir: tx >= x ? 1 : -1 });
    this.walk = setInterval(() => {
      i++;
      const t = i / steps;
      this.setPetPos(sx + (tx - sx) * t, this.seat ? this.groundY() : sy + (ty - sy) * t);
      if (i >= steps) { this.stopWalk(true); if (offEdge && this.seat) this.hopDown(dir); }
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
    const [px, py] = this.bodyPos(); const { w, h } = this.petSize();
    const wa = this.displayOfPet().workArea;
    let x = px + w - 50 + W <= wa.x + wa.width ? px + w - 50 : px - W + 50;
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
      ...b, minWidth: 360, minHeight: 420, frame: false, ...frameOpts(), resizable: true, show: false,
      title: `${this.settings.get().general.name} — Sohbet`, skipTaskbar: false,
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
      minWidth: 760, minHeight: 520, frame: false, ...frameOpts(), show: false,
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
    if (this.banner) { this.setBannerInteractive(false); this.banner.setBounds(bounds); this.banner.showInactive(); send(); return; }
    this.banner = new BrowserWindow({
      ...bounds, transparent: true, frame: false, resizable: false, hasShadow: false, alwaysOnTop: true,
      skipTaskbar: true, focusable: false, show: false, backgroundColor: '#00000000', webPreferences: secureWebPrefs(),
    });
    lockDown(this.banner);
    // Clicks only on the card; around it they go to the windows below. Windows and macOS: the
    // window lets every click through and gets mouse moves, and the page says when the pointer
    // is over the card (banner:hit). Linux/X11: the page sends the card's rect (banner:input).
    this.bannerInteractive = null; this.setBannerInteractive(false);
    this.banner.loadURL(URL('banner/index.html'));
    this.banner.once('ready-to-show', () => { this.banner.showInactive(); send(); });
    this.banner.on('closed', () => { this.banner = null; });
  }
  hideBanner() { this.banner?.hide(); }
  setBannerInteractive(on) {
    if (IS_LINUX || !this.banner || this.bannerInteractive === on) return;
    this.bannerInteractive = on;
    this.banner.setIgnoreMouseEvents(!on, { forward: true });
  }
  setBannerInput({ rects, dpr } = {}) { return this.setInputShape(this.banner, rects, dpr).then(Boolean); }

  broadcast(channel, payload) {
    for (const w of [this.pet, this.chat, this.settingsWin, this.banner]) if (w && !w.isDestroyed()) w.webContents.send(channel, payload);
  }

  kindOf(webContents) {
    if (this.pet?.webContents === webContents) return 'pet';
    if (this.chat?.webContents === webContents) return 'chat';
    if (this.settingsWin?.webContents === webContents) return 'settings';
    if (this.banner?.webContents === webContents) return 'banner';
    if (this.menu.owns(webContents)) return 'menu';
    return null;
  }
}

module.exports = { Windows };
