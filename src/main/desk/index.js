// The other apps' windows, in Electron's screen coordinates, without Pofuduk's own.
// Asked only when the panda looks for a place to land or sit, and every few seconds while it
// sits on a window; never in the background otherwise.
const { screen } = require('electron');
const { createSource } = require('./sources');
const { IS_WIN } = require('../platform');

class Desk {
  constructor({ log = () => {} } = {}) {
    this.log = log;
    this.source = undefined;     // undefined: not looked yet, null: none on this desktop
    this.pending = null; this.cache = null; this.fails = 0; this.lastError = '';
    this.works = false;          // a list came back at least once
  }

  async ready() {
    if (this.source !== undefined) return this.source;
    this.pending ||= createSource().catch((e) => { this.lastError = e.message; return null; });
    this.source = await this.pending;
    return this.source;
  }
  // at start: find the source and ask once, so settings can say whether this works here
  async probe() { if (await this.ready()) await this.windows({ maxAge: 0 }); return this.kind(); }
  kind() { return this.source && this.works ? this.source.kind : null; }

  // ownBounds: the pet window's bounds as Electron sees them; on KDE they map the compositor's
  // units onto Electron's (they are equal unless an X11 app is scaled).
  // Resolves to [] when this desktop has no source, null when this one look failed.
  async windows({ maxAge = 250, ownBounds = null } = {}) {
    const src = await this.ready(); if (!src) return [];
    if (this.cache && Date.now() - this.cache.at < maxAge) return this.cache.list;
    let raw;
    try { raw = await src.list(); this.fails = 0; this.works = true; }
    catch (e) {
      this.lastError = e.message; this.log('[desk]', e.message);
      if (++this.fails >= 4) { this.log('[desk] giving up on', src.kind); src.close?.(); this.source = null; }
      return null;
    }
    const wins = Array.isArray(raw) ? raw : Array.isArray(raw?.windows) ? raw.windows : [];
    const list = this.map(wins, ownBounds);
    this.pointer = raw?.cursor && Number.isFinite(raw.cursor.x) && Number.isFinite(raw.cursor.y) ? this.mapPoint(raw.cursor) : null;
    this.cache = { at: Date.now(), list };
    return list;
  }
  // where the pointer is right now, if this desktop's source can tell (KDE); null otherwise
  async cursor(ownBounds = null) {
    if ((await this.ready())?.kind !== 'kwin') return null;
    const list = await this.windows({ maxAge: 0, ownBounds });
    return list ? this.pointer : null;
  }

  map(raw, ownBounds) {
    const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : NaN);
    let f = (w) => w;
    this.mapPoint = (p) => p;
    if (this.source?.kind === 'kwin' && ownBounds) {
      const me = raw.find(w => w.pid === process.pid && Math.abs(w.w / w.h - ownBounds.width / ownBounds.height) < 0.02);
      if (me && me.w > 0) {
        const s = ownBounds.width / me.w;
        if (Math.abs(s - 1) > 0.01 || me.x !== ownBounds.x || me.y !== ownBounds.y) {
          f = (w) => ({ ...w, x: ownBounds.x + (w.x - me.x) * s, y: ownBounds.y + (w.y - me.y) * s, w: w.w * s, h: w.h * s });
          this.mapPoint = (p) => ({ x: ownBounds.x + (p.x - me.x) * s, y: ownBounds.y + (p.y - me.y) * s });
        }
      }
    } else if (this.source?.kind === 'win32' && IS_WIN) {
      f = (w) => { const r = screen.screenToDipRect(null, { x: w.x, y: w.y, width: w.w, height: w.h }); return { ...w, x: r.x, y: r.y, w: r.width, h: r.height }; };
    }
    const out = [];
    for (const w of raw) {
      if (!w || w.pid === process.pid) continue;
      const m = f({ id: String(w.id), pid: w.pid, x: num(w.x), y: num(w.y), w: num(w.w), h: num(w.h), full: !!w.full });
      if ([m.x, m.y, m.w, m.h].some(Number.isNaN) || m.w < 60 || m.h < 40) continue;
      out.push(m);
    }
    return out;
  }

  status() { return { kind: this.kind() ?? null, error: this.source === null ? this.lastError : '' }; }
  close() { try { this.source?.close?.(); } catch {} }
}

module.exports = { Desk };
