// AI subscription limits, turned into moments worth a reaction (a limit crossing 80/95/100 %,
// "at this pace it fills before the reset", a well-used window that just reset, a login that
// went stale). Three read-only sources, the first that answers wins:
//
//   1. Linux: the ai-usage service on the session D-Bus. Only Core(rev) is called (never Call),
//      with --auto-start=no, so the service is not started; Core returns '' when nothing
//      changed since `rev`, so polling once a minute costs almost nothing.
//   2. Every OS: the ai-usage app's last good fetch, limits-cache.json in its data folder
//      (its tray app runs on Windows and macOS too). Plain numbers, no logins in it.
//   3. Every OS, without ai-usage: Codex writes its own rate limits (5 h and weekly window,
//      used %, reset time) into its session logs with every reply; the newest one is read.
//      Claude Code keeps no such figure on disk, so Claude limits need ai-usage.
// No credentials of any tool are read.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const SERVICE = 'io.aiusage.Daemon', PATH = '/io/aiusage/Backend', IFACE = 'io.aiusage.Backend';
const DAY = 86400;

function busCore(rev) {
  return new Promise((resolve) => {
    execFile('busctl', ['--user', '--json=short', '--auto-start=no', 'call', SERVICE, PATH, IFACE, 'Core', 's', String(rev || '')],
      { timeout: 8000, maxBuffer: 32 * 1024 * 1024 }, (err, stdout, stderr) => {
        if (err) {
          const msg = `${stderr || err.message}`;
          resolve({ ok: false, reason: /not activatable|was not provided|ServiceUnknown|NameHasNoOwner|not found|No such/i.test(msg) ? 'not-running' : (err.code === 'ENOENT' ? 'no-busctl' : 'error'), detail: msg.slice(0, 200) });
          return;
        }
        try { const text = JSON.parse(stdout).data[0]; resolve({ ok: true, text }); }
        catch (e) { resolve({ ok: false, reason: 'error', detail: e.message }); }
      });
  });
}

// "2 sa 15 dk", "40 dk", "3 gün"
function span(sec) {
  sec = Math.max(0, Math.round(sec));
  if (sec >= 2 * DAY) return `${Math.round(sec / DAY)} gün`;
  const h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60);
  if (h && m) return `${h} sa ${m} dk`;
  if (h) return `${h} saat`;
  return `${Math.max(1, m)} dk`;
}
const DAYS = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];
function when(ts) {
  const d = new Date(ts * 1000), now = new Date();
  const hm = d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
  const days = Math.round((new Date(d.toDateString()) - new Date(now.toDateString())) / 864e5);
  if (days === 0) return `bugün ${hm}`;
  if (days === 1) return `yarın ${hm}`;
  if (days < 7) return `${DAYS[d.getDay()]} ${hm}`;
  return d.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long' });
}
const pct = (v) => `%${Math.round(v)}`;
function fmtTokens(n) {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1).replace('.', ',')} milyar`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1).replace('.', ',')} milyon`;
  if (n >= 1e3) return `${Math.round(n / 1e3)} bin`;
  return String(n);
}
const PERIOD = { today: 'Bugün', '1d': 'Bugün', '7d': 'Son 7 günde', '30d': 'Son 30 günde', '90d': 'Son 90 günde', month: 'Bu ay', year: 'Son bir yılda', '365d': 'Son bir yılda', all: 'Şimdiye kadar' };

// ---- source 2: the ai-usage app's cache file -------------------------------------------------
/** ai-usage's data folder, as ai_usage/storage.py data_dir() picks it. */
function aiUsageDir() {
  if (process.env.POFUDUK_AIUSAGE_DIR) return process.env.POFUDUK_AIUSAGE_DIR;
  if (process.env.AI_USAGE_HOME) return process.env.AI_USAGE_HOME;
  const h = os.homedir();
  const base = process.platform === 'win32' ? (process.env.LOCALAPPDATA || path.join(h, 'AppData', 'Local'))
    : process.platform === 'darwin' ? path.join(h, 'Library', 'Application Support')
    : (process.env.XDG_DATA_HOME || path.join(h, '.local', 'share'));
  return path.join(base, 'ai-usage');
}
const PROVIDERS = { claude: 'Claude', codex: 'Codex', gemini: 'Gemini', kimi: 'Kimi', qwen: 'Qwen', openai: 'OpenAI', anthropic: 'Anthropic', copilot: 'Copilot', cursor: 'Cursor' };
const providerName = (p) => (p && p === p.toLowerCase() ? PROVIDERS[p] || p.charAt(0).toUpperCase() + p.slice(1) : p);
const originOf = (a) => a.origin || (String(a.source || '').startsWith('Yerel') ? 'local' : String(a.source || '').startsWith('OmniRoute') ? 'router' : 'api');
const kindOf = (w) => w.kind || (w.minutes === 300 ? 'session' : w.minutes === 10080 ? 'weekly' : '');

/** ai_usage/model.py pace(): where usage stands against the elapsed share of the window. */
function pace(minutes, reset, used, now) {
  if (!minutes || !reset) return null;
  const length = minutes * 60, start = reset - length, elapsed = Math.min(Math.max(now - start, 0), length);
  if (elapsed < 60) return null;
  const u = Math.max(0, Math.min(100, used)); let exhausts = null;
  if (u > 0) { const eta = now + (100 - u) / (u / elapsed); if (eta < reset) exhausts = Math.floor(eta); }
  return { elapsed: Math.round(1000 * elapsed / length) / 10, exhausts };
}
/** limits-cache.json ({key: Account}) in the shape the D-Bus Core state uses. */
function stateFromCache(raw, excluded, now) {
  const accounts = [];
  for (const a of Object.values(raw || {})) {
    if (!a || typeof a !== 'object' || !a.key) continue;
    const maxAge = Number(a.max_age) || 1800;
    const windows = (Array.isArray(a.windows) ? a.windows : []).map((w) => {
      const used = 100 - Number(w.remaining ?? 100), reset = Number(w.reset) || null, observed = w.seen ?? a.seen;
      const fresh = a.seen != null && observed != null && now - observed >= -60 && now - observed <= maxAge
        && (a.valid_until == null || now <= a.valid_until) && (!reset || reset > now);
      return { label: w.label || '', kind: kindOf(w), scope: w.scope || '', minutes: w.minutes ?? null, used: Math.round(used * 100) / 100,
        reset, general: w.general !== false, fresh, pace: a.stale ? null : pace(w.minutes, reset, used, now) };
    });
    accounts.push({ key: a.key, provider: providerName(a.provider || ''), agent: a.agent || String(a.provider || '').toLowerCase(), origin: originOf(a),
      name: a.name || '', plan: a.plan || '', stale: !!a.stale, error: a.error || '', included: !excluded.has(a.key), windows });
  }
  return { rev: '', accounts };
}

// ---- source 3: Codex's own session logs ------------------------------------------------------
function codexSessions() {
  return process.env.POFUDUK_CODEX_DIR || path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'sessions');
}
/** The newest rollout file of the last three days (a session writes into the folder of the day it began). */
function newestRollout(root) {
  let best = null;
  for (let i = 0; i < 3; i++) {
    const d = new Date(Date.now() - i * 864e5);
    const dir = path.join(root, String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0'));
    let names = []; try { names = fs.readdirSync(dir); } catch { continue; }
    for (const n of names) {
      if (!n.startsWith('rollout-') || !n.endsWith('.jsonl')) continue;
      try { const st = fs.statSync(path.join(dir, n)); if (!best || st.mtimeMs > best.mtimeMs) best = { file: path.join(dir, n), mtimeMs: st.mtimeMs, size: st.size }; } catch {}
    }
  }
  return best;
}
/** The last rate_limits record in a rollout file's tail: {at, plan, windows: [{minutes, used, reset}]}. */
function readCodexLimits(file, size) {
  let fd; try {
    fd = fs.openSync(file, 'r'); const n = Math.min(size, 512 * 1024), buf = Buffer.alloc(n);
    fs.readSync(fd, buf, 0, n, size - n);
    const lines = buf.toString('utf8').split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      const l = lines[i]; if (!l.includes('"rate_limits"')) continue;
      let d; try { d = JSON.parse(l); } catch { continue; }
      const rl = d.payload?.rate_limits || d.payload?.info?.rate_limits; if (!rl) continue;
      const at = Math.floor((Date.parse(d.timestamp) || Date.now()) / 1000);
      const windows = [rl.primary, rl.secondary].filter(w => w && Number.isFinite(Number(w.used_percent))).map(w => ({
        minutes: Number(w.window_minutes) || null, used: Number(w.used_percent),
        reset: Number(w.resets_at) || (Number.isFinite(Number(w.resets_in_seconds)) ? at + Number(w.resets_in_seconds) : null),
      }));
      if (windows.length) return { at, plan: typeof rl.plan_type === 'string' ? rl.plan_type : '', windows };
    }
  } catch {} finally { if (fd != null) try { fs.closeSync(fd); } catch {} }
  return null;
}
const CODEX_FRESH = 2 * 3600;    // used % only grows until the reset, so an older reading is still a floor
function stateFromCodex(raw, now) {
  const windows = raw.windows.map(w => {
    const kind = w.minutes === 300 ? 'session' : w.minutes === 10080 ? 'weekly' : '';
    return { label: kind === 'session' ? '5 saat' : kind === 'weekly' ? 'Haftalık' : `${w.minutes} dk`, kind, scope: '', minutes: w.minutes, used: w.used, reset: w.reset,
      general: true, fresh: now - raw.at <= CODEX_FRESH && now - raw.at >= -60 && (!w.reset || w.reset > now), pace: pace(w.minutes, w.reset, w.used, now) };
  });
  return { rev: '', accounts: [{ key: 'codex-log', provider: 'Codex', agent: 'codex', origin: 'local', name: '', plan: raw.plan ? raw.plan.charAt(0).toUpperCase() + raw.plan.slice(1) : '', stale: false, error: '', included: true, windows }] };
}

function accountName(a) {
  const base = a.provider || a.agent || 'AI';
  return a.origin && a.origin !== 'local' && a.name ? `${base} (${a.name})` : base;
}
function windowName(w) {
  if (w.kind === 'session') return '5 saatlik';
  if (w.kind === 'weekly' && !w.scope) return 'haftalık';
  return w.label || w.kind;
}

class AiUsage {
  constructor({ store, emit }) {
    this.store = store;     // persisted { notified: {}, prev: {}, seeded }
    this.emit = emit;       // (event) => void
    this.rev = '';
    this.state = null;
    this.status = 'starting';
    this.source = '';       // 'dbus' | 'file' | 'codex'
    this.timer = null;
    this.codex = null;      // { file, mtimeMs, size, raw }
  }

  start(cfg) {
    this.cfg = cfg;
    if (this.timer) return;
    const tick = async () => { await this.poll().catch(() => {}); this.timer = setTimeout(tick, 60_000); };
    this.timer = setTimeout(tick, 4000);
  }
  stop() { clearTimeout(this.timer); this.timer = null; this.status = 'off'; }
  configure(cfg) { this.cfg = cfg; }

  async poll() {
    const now = Date.now() / 1000;
    // 1. Linux: the ai-usage service (it also has the token totals)
    if (process.platform === 'linux' && !process.env.POFUDUK_AIUSAGE_NO_BUS) {
      const r = await busCore(this.source === 'dbus' ? this.rev : '');
      if (r.ok) {
        this.status = 'ok'; this.source = 'dbus';
        if (!r.text) return;               // unchanged since last poll
        let state; try { state = JSON.parse(r.text); } catch { return; }
        this.rev = String(state.rev ?? '');
        this.state = state;
        this.analyze(state);
        return;
      }
    }
    // 2. the ai-usage app's last fetch, if it ran recently (its tray app on any OS)
    const dir = aiUsageDir(), cache = path.join(dir, 'limits-cache.json');
    try {
      const st = fs.statSync(cache);
      if (Date.now() - st.mtimeMs < 6 * 3600_000) {
        const raw = JSON.parse(fs.readFileSync(cache, 'utf8'));
        let excluded = []; try { excluded = JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8')).excluded || []; } catch {}
        const state = stateFromCache(raw, new Set(Array.isArray(excluded) ? excluded : []), now);
        if (state.accounts.length) { this.status = 'ok'; this.source = 'file'; this.state = state; this.analyze(state); return; }
      }
    } catch {}
    // 3. Codex's own rate-limit records
    const nf = newestRollout(codexSessions());
    if (nf && (!this.codex || nf.file !== this.codex.file || nf.mtimeMs !== this.codex.mtimeMs || nf.size !== this.codex.size)) {
      const raw = readCodexLimits(nf.file, nf.size);
      // a session that just began has no record yet: keep the last one we saw
      this.codex = { ...nf, raw: raw && (!this.codex?.raw || raw.at >= this.codex.raw.at) ? raw : this.codex?.raw || null };
    }
    if (this.codex?.raw) { const state = stateFromCodex(this.codex.raw, now); this.status = 'ok'; this.source = 'codex'; this.state = state; this.analyze(state); return; }
    this.status = 'none'; this.source = ''; this.state = null;
  }

  // Every account ai-usage lists. Its "excluded" only keeps an account out of its tray icon's
  // figure; the account is still shown there, so it is watched here too unless asked otherwise.
  accounts(state = this.state) {
    if (!state) return [];
    return (state.accounts || []).filter(a => (a.included || !this.cfg?.onlyIncluded) && !a.error);
  }

  // One record per usage window (account + kind + scope), not per reset time: providers move the
  // reset time around between polls (by seconds to half an hour), and keying on it would repeat
  // the same warning. A new period starts only when the old one is over (its reset time passed
  // or usage fell) and the reset time jumped forward.
  analyze(state) {
    const cfg = this.cfg || {};
    const n = this.store.notified ||= {};
    delete this.store.prev;                   // older format
    const seedingAll = !this.store.seeded;   // first ever look: remember, don't react
    const now = Date.now() / 1000;
    const levels = [].concat(cfg.levels ?? [80, 95]).map(Number).filter(Boolean).sort((a, b) => a - b).concat(100);
    for (const a of this.accounts(state)) {
      // an account seen for the first time (a new source, a new login): remember, don't react
      const ak = `acct:${a.key}`, seeding = seedingAll || !n[ak];
      n[ak] = { seen: now };
      if (a.stale) {
        const k = `stale:${a.key}`;
        if (cfg.stale !== false && !seeding && !(n[k] > now - DAY)) { n[k] = now; this.emit({ kind: 'stale', level: 'info', account: accountName(a) }); }
        continue;
      }
      for (const w of a.windows || []) {
        if (!w.fresh || !w.reset) continue;
        const id = `${a.key}:${w.kind}:${w.scope || ''}`;
        let r = n[id]; if (r && typeof r !== 'object') r = null;
        const ended = r && (r.reset <= now + 60 || w.used + 5 < r.used);
        if (!r || (ended && w.reset - r.reset > 600)) {
          // a well-used window that just reset: good news
          if (r && cfg.resets !== false && !seeding && w.general && r.used >= 60 && w.used < 15) this.emit({ kind: 'reset', level: 'good', account: accountName(a), window: windowName(w), was: r.used });
          r = n[id] = { reset: w.reset, used: w.used, level: 0, pace: 0 };
          // starting already past a threshold (e.g. on the first look) counts as told
          if (seeding) r.level = levels.filter(l => w.used >= l).pop() || 0;
        }
        r.reset = w.reset; r.seen = now;
        const crossed = levels.filter(l => w.used >= l).pop();
        if (crossed && r.level < crossed) {
          r.level = crossed;
          if (!seeding && (w.general || crossed >= 95)) this.emit({ kind: 'limit', level: crossed >= 95 ? 'crit' : 'warn', used: w.used, threshold: crossed, account: accountName(a), window: windowName(w), reset: w.reset, inSec: w.reset - now });
        }
        const ex = w.pace?.exhausts;
        if (cfg.pace !== false && ex && ex < w.reset && w.used >= 50 && w.used < 95 && !r.pace) {
          r.pace = 1;
          if (!seeding && w.general) this.emit({ kind: 'pace', level: 'warn', used: w.used, account: accountName(a), window: windowName(w), exhausts: ex, reset: w.reset });
        }
        r.used = w.used;
      }
    }
    // forget windows not seen for 8 days (removed accounts), old stale marks, older formats
    for (const [k, v] of Object.entries(n)) {
      if (typeof v === 'object' ? !(v?.seen > now - 8 * DAY) : !(k.startsWith('stale:') && v > now - 8 * DAY)) delete n[k];
    }
    this.store.seeded = true;
    this.store.dirty = true;
  }

  /** Short Turkish summary, for the chat tool and the settings page. */
  summary() {
    if (this.status !== 'ok' || !this.state) return 'Limit verisi bulunamadı: ai-usage uygulaması çalışmıyor, Codex kayıtlarında da son günlerde limit bilgisi yok.';
    const now = Date.now() / 1000, lines = [];
    for (const a of this.accounts()) {
      const ws = (a.windows || []).filter(w => w.fresh && (w.general || w.used >= 50));
      if (!ws.length) continue;
      const parts = ws.map(w => {
        let s = `${windowName(w)} ${pct(w.used)}`;
        if (w.reset) s += ` (${span(w.reset - now)} sonra sıfırlanır)`;
        if (w.pace?.exhausts && w.pace.exhausts < w.reset && w.used < 100) s += ` — bu hızla ${when(w.pace.exhausts)} dolar`;
        return s;
      });
      lines.push(`${accountName(a)}${a.plan ? ` ${a.plan}` : ''}: ${parts.join(', ')}${a.stale ? ' (eski veri)' : ''}`);
    }
    const t = this.state.tokens;
    if (t?.totals?.tokens) lines.push(`${PERIOD[t.period] || 'Seçili dönemde'}: ${fmtTokens(t.totals.tokens)} token${t.totals.cost ? `, API fiyatıyla ~$${t.totals.cost.toFixed(0)}` : ''}${t.projects?.[0]?.name ? `; en çok "${t.projects[0].name}" projesinde` : ''}.`);
    if (lines.length && this.source === 'codex') lines.push('(Codex’in kendi kayıtlarından; Claude limitleri için ai-usage uygulaması gerekir.)');
    return lines.length ? lines.join('\n') : 'İzlenen hesapta güncel limit verisi yok.';
  }

  /** One-liners for idle chatter, built only from current data. */
  facts() {
    if (this.status !== 'ok' || !this.state) return [];
    const now = Date.now() / 1000, out = [];
    for (const a of this.accounts()) for (const w of a.windows || []) {
      if (!w.fresh || !w.general) continue;
      const name = `${accountName(a)} ${windowName(w)}`;
      if (w.used >= 1 && w.used < 30) out.push(`${name} limitin ${pct(w.used)} dolu, gönlünce kullanabilirsin 🎋`);
      else if (w.used >= 30 && w.used < 80 && !(w.pace?.exhausts && w.pace.exhausts < w.reset)) out.push(`${name} limitin ${pct(w.used)} dolu, hız gayet iyi.`);
      else if (w.used >= 80 && w.used < 100) out.push(`${name} limitin ${pct(w.used)} doldu, idareli gidelim mi?`);
      if (w.kind === 'session' && w.used >= 40 && w.reset - now < 1800) out.push(`${accountName(a)} 5 saatlik pencere ${span(w.reset - now)} sonra sıfırlanıyor!`);
    }
    const t = this.state.tokens;
    if (t?.totals?.tokens > 1e5) out.push(`${PERIOD[t.period] || 'Bu dönemde'} ${fmtTokens(t.totals.tokens)} token işledik${t.totals.cost ? ` (API fiyatıyla ~$${t.totals.cost.toFixed(0)})` : ''} 😮`);
    if (t?.projects?.[0]?.name) out.push(`En çok "${t.projects[0].name}" projesinde çalışmışız.`);
    const hit = t?.insights?.cache_hit_rate;
    if (hit > 0.5) out.push(`Önbellek isabetin %${Math.round(hit * 100)}, çok verimli!`);
    const bd = t?.insights?.busiest_day;
    if (bd?.day && bd.tokens && !['today', '1d'].includes(t.period)) out.push(`En yoğun günümüz ${new Date(bd.day).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long' })} olmuş: ${fmtTokens(bd.tokens)} token!`);
    return out;
  }
}

module.exports = { AiUsage, span, when, pct, stateFromCache, stateFromCodex, readCodexLimits, newestRollout, aiUsageDir };
