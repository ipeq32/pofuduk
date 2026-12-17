// Anonymous usage count (Settings → Hakkında → "İsimsiz kullanım sayımı"), so that the number
// of people who use Pofuduk can be known.
//
// While the switch is on, Pofuduk sends one small POST a day to the site's Worker
// (pofuduk-site: src/worker/index.js): {"app":"pofuduk","id","v","os","arch"}. id is a random
// UUID made on the first send and kept in the settings; nothing else goes with it: no name, no
// settings, no messages. The Worker keeps one row per install and UTC day and does not write the
// IP address to its database. The first ping goes five minutes after start (a short run sends nothing), then the
// day is looked at every hour. Turned off: nothing is sent and the timers stop.
// Nothing is sent from a checkout, with --smoke (main.js), under CI (the workflows start
// installed copies in their tests) or from the Microsoft Store build, which Partner Center
// counts. POFUDUK_PING_URL points it at a test server, also from a checkout, and sends after 3 s.
const { app, net } = require('electron');
const crypto = require('crypto');

const PING = 'https://pofuduk.kshup.com/api/ping';
const FIRST_MS = 5 * 60_000, EVERY_MS = 3600_000;
const ARCH = new Set(['x64', 'arm64', 'ia32', 'arm']);

class UsageCount {
  /** settings: the Settings store (usage: { count, id, day }). */
  constructor({ settings }) {
    this.settings = settings; this.first = null; this.timer = null; this.busy = false;
  }

  enabled() {
    if (this.settings.get().usage?.count === false) return false;
    if (process.env.POFUDUK_PING_URL) return true;
    return app.isPackaged && !process.windowsStore && !process.env.CI;
  }

  start() {
    this.stop();
    if (!this.enabled()) return;
    this.first = setTimeout(() => this.tick(), process.env.POFUDUK_PING_URL ? 3000 : FIRST_MS);
    this.timer = setInterval(() => this.tick(), EVERY_MS);
  }
  stop() { clearTimeout(this.first); clearInterval(this.timer); this.first = this.timer = null; }

  /** Sends today's ping unless it went already; a failure waits for the next hour. */
  async tick() {
    const day = new Date().toISOString().slice(0, 10);
    const u = this.settings.get().usage || {};
    if (this.busy || !this.enabled() || u.day === day) return;
    this.busy = true;
    try {
      const id = u.id || crypto.randomUUID();
      if (!u.id) this.settings.set({ usage: { id } });
      const body = JSON.stringify({ app: 'pofuduk', id, v: app.getVersion(), os: process.platform, arch: ARCH.has(process.arch) ? process.arch : 'other' });
      const r = await net.fetch(process.env.POFUDUK_PING_URL || PING, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal: AbortSignal.timeout(20_000),
      });
      if (r.ok) this.settings.set({ usage: { day } });
    } catch { /* offline: the next hour tries again */ } finally { this.busy = false; }
  }
}

module.exports = { UsageCount };
