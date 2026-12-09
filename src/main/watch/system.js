// System health: once a minute, reports what is worth a word: an app eating the CPU or memory
// for a while, a disk running full, a reboot that is due (Linux: kernel or NVIDIA driver updated
// but the old one still loaded; Windows: Windows Update waiting; macOS: system updates waiting),
// a hot CPU (Linux: hwmon; Windows: ACPI thermal zones; macOS: the CPU slowed down for heat),
// a machine that hasn't been restarted for days. Every alert has a cooldown.
// Linux reads /proc and /sys (no child processes). Windows and macOS read the overall figures
// from the OS and list processes (PowerShell / ps) only when the CPU or memory is under strain.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const IS_LINUX = process.platform === 'linux', IS_WIN = process.platform === 'win32', IS_MAC = process.platform === 'darwin';

const NCPU = os.cpus().length;
const PAGE = 4096;
const HZ = 100;   // USER_HZ on Linux

function read(p) { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } }

// "chrome", "cursor", "pofuduk": a readable name for a process, so an app's many processes add up
const GENERIC = new Set(['electron', 'node', 'python', 'python3', 'java', 'bash', 'sh', 'zsh', 'wine', 'wine64-preloader', 'mono', 'dotnet', 'ruby', 'perl', 'Isolated Web Co', 'Web Content']);
const ALIAS = { 'Isolated Web Co': 'firefox', 'Web Content': 'firefox', 'chrome_crashpad': 'chrome', 'code-oss': 'code', kwin_wayland: 'KWin', plasmashell: 'Plasma', baloo_file: 'Baloo (dosya dizinleyici)', baloo_file_extr: 'Baloo (dosya dizinleyici)', 'ollama': 'Ollama', 'ollama_llama_se': 'Ollama',
  // Windows
  msedge: 'Edge', Code: 'VS Code', MsMpEng: 'Windows Defender', MpDefenderCoreService: 'Windows Defender', SearchIndexer: 'Windows arama dizinleyicisi', TiWorker: 'Windows Update', TrustedInstaller: 'Windows Update', 'Memory Compression': 'Bellek sıkıştırma (Windows)', dwm: 'Masaüstü pencere yöneticisi (dwm)', 'ollama app': 'Ollama',
  // macOS
  kernel_task: 'kernel_task (macOS)', WindowServer: 'WindowServer (macOS)', mds_stores: 'Spotlight dizinleyici', mds: 'Spotlight dizinleyici', mdworker_shared: 'Spotlight dizinleyici' };
const run = (file, args, timeout = 15000) => new Promise((resolve) => {
  execFile(file, args, { timeout, windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (err, stdout) => resolve(err ? null : String(stdout)));
});

function appName(pid, comm) {
  if (ALIAS[comm]) return ALIAS[comm];
  if (!GENERIC.has(comm)) return comm;
  const args = read(`/proc/${pid}/cmdline`).split('\0').filter(Boolean);
  const appPath = args.find(a => a.startsWith('--app-path='));   // Electron helpers
  if (appPath) { const parts = appPath.slice(11).split('/').filter(p => p && !['resources', 'app', 'app.asar', 'usr', 'share', 'lib', 'opt'].includes(p)); if (parts.length) return parts[parts.length - 1]; }
  for (const a of args.slice(1)) {
    if (a.startsWith('-')) continue;
    const m = a.match(/([^/]+?)(\.(m?js|py|jar|exe|asar))?$/);
    if (!m) continue;
    let name = m[1];
    if (['app', 'main', 'index', 'resources', '__main__'].includes(name)) { const parts = a.split('/'); name = parts.find(p => !['usr', 'lib', 'share', 'opt', 'home', 'resources', 'app', 'bin', ''].includes(p) && !p.startsWith('.')) || name; }
    if (name.includes('ozone-platform')) continue;
    return name;
  }
  return comm;
}

class SystemWatch {
  constructor({ emit, store }) {
    // every alert is emitted right after cooled() said yes; it carries that cooldown key so the
    // hub can take the cooldown back if the alert could not be shown (panda hidden, quiet hours)
    this.emit = (e) => { emit({ ...e, cool: this.coolKey }); this.coolKey = null; };
    this.store = store;  // store.cool: { key: unix seconds of last alert }
    this.prevCpu = null; this.prevProc = new Map(); this.prevAt = 0;
    this.busyStreak = 0; this.hogStreak = new Map(); this.hotStreak = 0;
    this.last = null;
    this.winReboot = []; this.winRebootAt = 0;
    this.macUpdates = []; this.macUpdatesAt = 0;
    this.winTempAt = 0; this.throttleStreak = 0;
  }
  start(cfg) {
    this.cfg = cfg;
    if (this.timer) return;
    const tick = async () => {
      try { await this.sample(); } catch (e) { console.error('[system]', e.message); }
      if (this.timer) this.timer = setTimeout(tick, 60_000);
    };
    this.timer = setTimeout(tick, 15_000);
  }
  configure(cfg) { this.cfg = cfg; }
  stop() { clearTimeout(this.timer); this.timer = null; }

  cooled(key, sec) {
    const c = this.store.cool ||= {}; const now = Date.now() / 1000;
    if (c[key] && now - c[key] < sec) return false;
    c[key] = now; this.store.dirty = true; this.coolKey = key; return true;
  }

  // ---- one sample ------------------------------------------------------------------------
  /** A snapshot {at, busy, mem, byCpu, byMem, temp, uptime}; `acc` keeps the previous counters
   *  (CPU use is a difference). `procs`: on Windows/macOS, whether to list processes: 'auto'
   *  lists them only when the CPU or memory is under strain. */
  async measure(acc, procs = 'auto') {
    return IS_LINUX ? this.measureProc(acc) : this.measureOs(acc, procs);
  }

  /** Windows / macOS: overall CPU from os.cpus(), memory from the OS, processes on demand. */
  async measureOs(acc, procs) {
    const now = Date.now();
    let idle = 0, total = 0;
    for (const c of os.cpus()) { const t = c.times; idle += t.idle; total += t.user + t.nice + t.sys + t.idle + t.irq; }
    let busy = null;
    if (acc.prevCpu) { const dt = total - acc.prevCpu.total; busy = dt > 0 ? 1 - (idle - acc.prevCpu.idle) / dt : null; }
    acc.prevCpu = { idle, total };
    const mem = {};
    const avail = IS_MAC ? await macAvailable() : os.freemem();   // macOS: free pages alone read near zero
    if (avail != null) { mem.MemTotal = os.totalmem(); mem.MemAvailable = avail; }
    const strained = (busy != null && busy >= Math.min(0.85, Math.max(3, NCPU * 0.25) / NCPU * 0.9)) || (mem.MemTotal && mem.MemAvailable / mem.MemTotal < 0.12);
    let byCpu = [], byMem = [];
    if (procs === true || (procs === 'auto' && strained)) {
      const list = IS_WIN ? await winProcs() : await macProcs();
      if (list) {
        // Windows reports CPU time used so far (a difference makes it a rate); ps on macOS
        // reports a recent average already
        const secs = acc.procAt && now - acc.procAt < 180_000 ? (now - acc.procAt) / 1000 : 0;
        const apps = new Map(), procNow = new Map();
        for (const p of list) {
          let cores = p.cores;
          if (cores == null) { procNow.set(p.pid, p.cpuMs); const prev = acc.prevProc?.get(p.pid); cores = secs && prev != null ? Math.max(0, (p.cpuMs - prev) / 1000 / secs) : 0; }
          if (cores < 0.02 && p.rss < 64 * 1024 * 1024) continue;
          const name = ALIAS[p.name] || p.name;
          const a = apps.get(name) || { name, cores: 0, rss: 0, procs: 0 };
          a.cores += cores; a.rss += p.rss; a.procs++; apps.set(name, a);
        }
        acc.prevProc = procNow; acc.procAt = now;
        const all = [...apps.values()];
        byCpu = [...all].sort((a, b) => b.cores - a.cores).slice(0, 8); byMem = [...all].sort((a, b) => b.rss - a.rss).slice(0, 8);
      }
    } else acc.procAt = 0;   // the next listing starts over (a stale baseline would average over the gap)
    acc.prevAt = now;
    // heat: Windows asks PowerShell (heavy), so only when the CPU is busy or every 10 minutes
    let temp = null, throttle = null;
    if (IS_WIN && (procs === true || (busy != null && busy >= 0.5) || now - this.winTempAt > 10 * 60_000)) { this.winTempAt = now; temp = await winTemp(); }
    if (IS_MAC) throttle = await macThrottle();
    return { at: now, busy, mem, byCpu, byMem, temp, throttle, uptime: os.uptime() };
  }

  /** Linux: read /proc into a snapshot. */
  measureProc(acc) {
    const now = Date.now();
    // overall CPU
    const cpuLine = read('/proc/stat').split('\n')[0].trim().split(/\s+/).slice(1).map(Number);
    const idle = cpuLine[3] + (cpuLine[4] || 0), total = cpuLine.reduce((a, b) => a + b, 0);
    let busy = null;
    if (acc.prevCpu) { const dt = total - acc.prevCpu.total; busy = dt > 0 ? 1 - (idle - acc.prevCpu.idle) / dt : null; }
    acc.prevCpu = { idle, total };
    // memory
    const mem = {}; for (const l of read('/proc/meminfo').split('\n')) { const m = l.match(/^(\w+):\s+(\d+)/); if (m) mem[m[1]] = Number(m[2]) * 1024; }
    // processes, grouped by app: cpu cores in use since the last sample, resident memory
    const apps = new Map(); const procNow = new Map(); const secs = acc.prevAt ? (now - acc.prevAt) / 1000 : 0;
    for (const d of fs.readdirSync('/proc')) {
      if (!/^\d+$/.test(d)) continue;
      const stat = read(`/proc/${d}/stat`); if (!stat) continue;
      const close = stat.lastIndexOf(')'); const comm = stat.slice(stat.indexOf('(') + 1, close);
      const f = stat.slice(close + 2).split(' ');
      const ticks = Number(f[11]) + Number(f[12]); const rss = Number(f[21]) * PAGE;
      procNow.set(d, ticks);
      if (!rss && !ticks) continue;          // kernel threads
      const prev = acc.prevProc?.get(d);
      const cores = secs && prev != null ? Math.max(0, (ticks - prev) / HZ / secs) : 0;
      if (cores < 0.02 && rss < 64 * 1024 * 1024) continue;   // only resolve names for what matters
      const name = appName(d, comm);
      const a = apps.get(name) || { name, cores: 0, rss: 0, procs: 0 };
      a.cores += cores; a.rss += rss; a.procs++; apps.set(name, a);
    }
    acc.prevProc = procNow; acc.prevAt = now;
    const list = [...apps.values()];
    const byCpu = [...list].sort((a, b) => b.cores - a.cores), byMem = [...list].sort((a, b) => b.rss - a.rss);
    return { at: now, busy, mem, byCpu: byCpu.slice(0, 8), byMem: byMem.slice(0, 8), temp: this.cpuTemp(), uptime: os.uptime() };
  }

  async sample() {
    const cfg = this.cfg || {};
    const snap = await this.measure(this);
    this.last = snap;
    const { busy, mem, byCpu, byMem, temp, throttle } = snap;
    if (busy == null) return;   // first sample: deltas not ready

    // ---- alerts
    if (cfg.cpu !== false) {
      this.busyStreak = busy >= 0.85 ? this.busyStreak + 1 : 0;
      if (this.busyStreak >= 3 && this.cooled('cpu-busy', 45 * 60)) {
        const top = byCpu.filter(a => a.cores >= 0.5).slice(0, 2);
        this.emit({ kind: 'cpu', level: 'warn', busy, top });
      }
      // one app holding several cores for a while (a runaway build, a stuck tab...)
      const hogMin = Math.max(3, NCPU * 0.25);
      for (const a of byCpu.slice(0, 5)) {
        const s = a.cores >= hogMin ? (this.hogStreak.get(a.name) || 0) + 1 : 0;
        this.hogStreak.set(a.name, s);
        if (s >= 5 && this.busyStreak < 3 && this.cooled(`hog:${a.name}`, 60 * 60)) this.emit({ kind: 'cpu-hog', level: 'info', app: a, minutes: s });
      }
    }
    if (cfg.ram !== false && mem.MemTotal) {
      const free = mem.MemAvailable / mem.MemTotal;
      if (free < 0.1 && this.cooled('ram', 30 * 60)) this.emit({ kind: 'ram', level: free < 0.05 ? 'crit' : 'warn', free, avail: mem.MemAvailable, total: mem.MemTotal, top: byMem.slice(0, 3) });
      const swapUsed = (mem.SwapTotal || 0) - (mem.SwapFree || 0);
      if (mem.SwapTotal && swapUsed > 4 * 2 ** 30 && swapUsed / mem.SwapTotal > 0.5 && free < 0.25 && this.cooled('swap', 2 * 3600)) this.emit({ kind: 'swap', level: 'info', used: swapUsed, total: mem.SwapTotal });
    }
    if (cfg.disk !== false) {
      const roots = IS_WIN ? [[`${process.env.SystemDrive || 'C:'}\\`, 'sistem diski'], [path.parse(os.homedir()).root, 'ev klasörünün diski']] : [['/', 'sistem diski'], [os.homedir(), 'ev klasörünün diski']];
      for (const [mp, label] of roots) {
        let st; try { st = fs.statfsSync(mp); } catch { continue; }
        const freeB = st.bavail * st.bsize, totalB = st.blocks * st.bsize, ratio = freeB / totalB;
        if ((ratio < 0.08 || freeB < 15 * 2 ** 30) && this.cooled(`disk:${st.type}:${totalB}`, 12 * 3600)) { this.emit({ kind: 'disk', level: ratio < 0.04 ? 'crit' : 'warn', label, free: freeB, total: totalB }); break; }
      }
    }
    if (cfg.temp !== false && temp != null) {
      this.hotStreak = temp >= 90 ? this.hotStreak + 1 : 0;
      if (this.hotStreak >= 2 && this.cooled('temp', 30 * 60)) this.emit({ kind: 'temp', level: temp >= 95 ? 'crit' : 'warn', temp, top: byCpu.slice(0, 1) });
    }
    // macOS gives no temperature without root, but says when it slows the CPU down for heat
    if (cfg.temp !== false && throttle) {
      this.throttleStreak = throttle.limit < 80 || throttle.level >= 2 ? this.throttleStreak + 1 : 0;
      if (this.throttleStreak >= 2 && this.cooled('temp', 30 * 60)) this.emit({ kind: 'throttle', level: throttle.limit < 60 || throttle.level >= 3 ? 'crit' : 'warn', limit: throttle.limit, top: byCpu.slice(0, 1) });
    }
    if (cfg.updates !== false) {
      if (IS_WIN) await this.checkWinReboot();
      const r = this.rebootReasons();
      if (r.length && this.cooled(`reboot:${r.map(x => x.key).join(',')}`, 20 * 3600)) this.emit({ kind: 'reboot', level: 'warn', reasons: r });
      if (IS_MAC) {
        await this.checkMacUpdates();
        const u = this.macUpdates;
        if (u.length && this.cooled(`updates:${u.join(',')}`, 20 * 3600)) this.emit({ kind: 'updates', level: 'info', names: u });
      }
    }
    if (cfg.uptime !== false) {
      const days = os.uptime() / 86400, limit = Number(cfg.uptimeDays) || 7;
      if (days >= limit && this.cooled('uptime', 24 * 3600)) this.emit({ kind: 'uptime', level: 'info', days });
    }
  }

  cpuTemp() {
    if (!IS_LINUX) return null;   // Windows and macOS: measureOs()
    try {
      for (const h of fs.readdirSync('/sys/class/hwmon')) {
        const name = read(`/sys/class/hwmon/${h}/name`).trim();
        if (!['k10temp', 'coretemp', 'zenpower', 'cpu_thermal'].includes(name)) continue;
        const v = Number(read(`/sys/class/hwmon/${h}/temp1_input`)); if (v) return v / 1000;
      }
    } catch {}
    return null;
  }

  /** Updated but not yet loaded: the running kernel's modules are gone, or the NVIDIA driver in
   *  memory is older than the installed one. (Arch-style paths; silently nothing elsewhere.) */
  rebootReasons() {
    if (IS_WIN) return this.winReboot;
    if (!IS_LINUX) return [];
    const out = [], rel = os.release();
    if (fs.existsSync('/usr/lib/modules') && !fs.existsSync(`/usr/lib/modules/${rel}`)) {
      let installed = ''; try { installed = fs.readdirSync('/usr/lib/modules').filter(d => !d.includes('lts') === !rel.includes('lts')).sort().pop() || ''; } catch {}
      out.push({ key: `kernel:${rel}`, text: `çekirdek güncellendi (${rel} çalışıyor${installed ? `, ${installed} kurulu` : ''})` });
    }
    const loaded = read('/sys/module/nvidia/version').trim();
    if (loaded) {
      let inst = ''; try { const pkg = fs.readdirSync('/var/lib/pacman/local').find(d => /^nvidia-utils-\d/.test(d)); if (pkg) inst = pkg.replace(/^nvidia-utils-/, '').replace(/-\d+$/, ''); } catch {}
      if (inst && inst !== loaded) out.push({ key: `nvidia:${loaded}:${inst}`, text: `NVIDIA sürücüsü güncellendi (yüklü ${loaded}, kurulu ${inst})` });
    }
    return out;
  }

  /** Windows: is an update waiting for a restart? (registry keys Windows Update and the
   *  servicing stack set; asked at most every 30 minutes) */
  async checkWinReboot() {
    if (Date.now() - this.winRebootAt < 30 * 60_000) return;
    this.winRebootAt = Date.now();
    const keys = [['HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\WindowsUpdate\\Auto Update\\RebootRequired', 'Windows Update'],
      ['HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Component Based Servicing\\RebootPending', 'Windows bileşen güncellemesi']];
    const out = [];
    for (const [key, what] of keys) if (await run('reg', ['query', key], 5000) != null) out.push({ key: `win:${what}`, text: `${what} yeniden başlatma bekliyor` });
    this.winReboot = out;
  }

  /** macOS: system updates the last background check found (read from the preferences file
   *  softwareupdated keeps; no network). Asked at most every 30 minutes. */
  async checkMacUpdates() {
    if (Date.now() - this.macUpdatesAt < 30 * 60_000) return;
    this.macUpdatesAt = Date.now();
    this.macUpdates = parseMacUpdates(await run('/usr/bin/defaults', ['read', '/Library/Preferences/com.apple.SoftwareUpdate', 'RecommendedUpdates'], 5000));
  }

  /** For the chat tool: what uses the CPU and memory right now (its own 1 s measurement, so
   *  the alert counters are not disturbed). */
  async top() {
    const acc = {}; await this.measure(acc, true); await new Promise(r => setTimeout(r, 1000));
    const s = await this.measure(acc, true);
    const gb = (b) => `${(b / 2 ** 30).toFixed(1).replace('.', ',')} GB`;
    const lines = [];
    if (s.busy != null) lines.push(`İşlemci: %${Math.round(s.busy * 100)} dolu (${NCPU} çekirdek)${s.temp ? `, ${Math.round(s.temp)}°C` : ''}${s.throttle && s.throttle.limit < 100 ? `, ısı yüzünden %${s.throttle.limit} hıza sınırlandı` : ''}`);
    if (s.mem.MemTotal) lines.push(`Bellek: ${gb(s.mem.MemTotal - s.mem.MemAvailable)} / ${gb(s.mem.MemTotal)} kullanımda`);
    lines.push('En çok işlemci: ' + (s.byCpu.filter(a => a.cores >= 0.05).slice(0, 5).map(a => `${a.name} ${a.cores.toFixed(1).replace('.', ',')} çekirdek`).join(', ') || '—'));
    lines.push('En çok bellek: ' + s.byMem.slice(0, 5).map(a => `${a.name} ${gb(a.rss)}${a.procs > 1 ? ` (${a.procs} süreç)` : ''}`).join(', '));
    lines.push(`Açık kalma süresi: ${(s.uptime / 86400).toFixed(1).replace('.', ',')} gün`);
    const rb = this.rebootReasons(); if (rb.length) lines.push(`Yeniden başlatma gerekiyor: ${rb.map(r => r.text).join('; ')}`);
    if (IS_MAC) { await this.checkMacUpdates(); if (this.macUpdates.length) lines.push(`Bekleyen sistem güncellemeleri: ${this.macUpdates.join(', ')}`); }
    lines.push(`(Bellek değerleri ${IS_WIN ? 'çalışma kümesi' : 'RSS'}: paylaşılan bellek birden çok kez sayılabilir, yaklaşık değerdir.)`);
    return lines.join('\n');
  }
}

// ---- Windows / macOS helpers -------------------------------------------------------------
/** Windows: the hottest ACPI thermal zone in °C (performance counters, no admin rights needed;
 *  HighPrecisionTemperature is in tenths of a kelvin). null where the firmware reports none. */
async function winTemp() {
  const ps = "Get-CimInstance Win32_PerfFormattedData_Counters_ThermalZoneInformation -ErrorAction SilentlyContinue | ForEach-Object { '{0}|{1}' -f $_.HighPrecisionTemperature, $_.Temperature }";
  return parseWinTemp(await run('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', ps], 10000));
}
function parseWinTemp(out) {
  if (!out) return null;
  let best = null;
  for (const l of out.split(/\r?\n/)) {
    const [hp, t] = l.trim().split('|').map(Number);
    const c = hp > 0 ? hp / 10 - 273.15 : t > 0 ? t - 273.15 : NaN;   // Temperature: whole kelvins
    if (c > 5 && c < 130 && (best == null || c > best)) best = c;
  }
  return best == null ? null : Math.round(best * 10) / 10;
}
/** macOS: `pmset -g therm` (no root): CPU_Speed_Limit (Intel, % of full speed) and the thermal
 *  warning level (any Mac). null when it says nothing. */
async function macThrottle() { return parseMacTherm(await run('/usr/bin/pmset', ['-g', 'therm'], 5000)); }
function parseMacTherm(out) {
  if (!out) return null;
  const lim = out.match(/CPU_Speed_Limit\s*=\s*(\d+)/), lvl = out.match(/thermal warning level (?:set to|is)\s*(\d+)/i);
  if (!lim && !lvl) return { limit: 100, level: 0 };
  return { limit: lim ? Math.min(100, Number(lim[1])) : 100, level: lvl ? Number(lvl[1]) : 0 };
}
/** macOS: display names out of `defaults read … RecommendedUpdates` (an old-style plist array). */
function parseMacUpdates(out) {
  if (!out) return [];
  const names = [...out.matchAll(/"Display Name"\s*=\s*"?([^";\n]+?)"?\s*;/g)].map(m => m[1].trim());
  return [...new Set(names)].slice(0, 5);
}
/** macOS: memory the system can still hand out (kern.memorystatus_level is a percentage). */
async function macAvailable() {
  const out = await run('/usr/sbin/sysctl', ['-n', 'kern.memorystatus_level'], 5000);
  const pct = Number(String(out || '').trim());
  return out != null && pct > 0 && pct <= 100 ? os.totalmem() * pct / 100 : null;
}
/** Windows: [{pid, name, cpuMs, rss}] from Get-Process (CPU time so far, working set). */
async function winProcs() {
  const ps = "[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-Process | ForEach-Object { '{0}|{1}|{2}|{3}' -f $_.Id, $_.ProcessName, [int64]$_.TotalProcessorTime.TotalMilliseconds, $_.WorkingSet64 }";
  const out = await run('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', ps]);
  if (out == null) return null;
  return out.split(/\r?\n/).map(l => l.split('|')).filter(f => f.length === 4 && f[0] !== '0')
    .map(([pid, name, ms, ws]) => ({ pid, name, cpuMs: Number(ms) || 0, rss: Number(ws) || 0 }));
}
/** macOS: [{pid, name, cores, rss}] from ps (%CPU is a recent average; app bundles by name). */
async function macProcs() {
  const out = await run('/bin/ps', ['-A', '-o', 'pid=,pcpu=,rss=,comm=']);
  if (out == null) return null;
  const list = [];
  for (const l of out.split('\n')) {
    const m = l.trim().match(/^(\d+)\s+([\d.]+)\s+(\d+)\s+(.+)$/); if (!m) continue;
    const comm = m[4], bundle = comm.match(/([^/]+)\.app\//);   // first .app in the path: the app, not its helper
    list.push({ pid: m[1], name: bundle ? bundle[1] : path.basename(comm), cores: Number(m[2]) / 100, rss: Number(m[3]) * 1024 });
  }
  return list;
}

module.exports = { SystemWatch, winProcs, macProcs, parseWinTemp, parseMacTherm, parseMacUpdates };
