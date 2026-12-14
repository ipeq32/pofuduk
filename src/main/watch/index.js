// Awareness hub: collects events from the watchers (ai-usage limits, AI agents finishing, system
// health), words them in Turkish, and hands them to the panda one at a time, by priority and
// within limits: a minimum gap between reactions, an hourly cap for the chatty ones, quiet hours,
// and what to do while the panda is hidden or asleep (the renderer decides the latter).
const fs = require('fs');
const path = require('path');
const os = require('os');
const { AiUsage, span, when } = require('./aiusage');
const { AgentWatch } = require('./agents');
const { OtherAgentWatch } = require('./others');
const { SystemWatch } = require('./system');

const PRIO = { crit: 5, done: 4, warn: 3, good: 2, info: 1 };
const MIN_GAP = 40_000;            // between two reactions
const MAX_AGE = { crit: 30 * 60_000, done: 5 * 60_000, warn: 15 * 60_000, good: 10 * 60_000, info: 3 * 60_000 };
const AGENT = { claude: 'Claude Code', codex: 'Codex' };
const SHORT = { claude: 'Claude', codex: 'Codex' };
const gb = (b) => `${(b / 2 ** 30).toFixed(b < 10 * 2 ** 30 ? 1 : 0).replace('.', ',')} GB`;
const cores = (c) => `${c.toFixed(1).replace('.', ',')} çekirdek`;
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const rand = (a, b) => a + Math.random() * (b - a);

function inQuiet(q) {
  if (!q?.enabled) return false;
  const [fh, fm] = String(q.from || '23:00').split(':').map(Number), [th, tm] = String(q.to || '08:00').split(':').map(Number);
  const d = new Date(), m = d.getHours() * 60 + d.getMinutes(), a = fh * 60 + fm, b = th * 60 + tm;
  return a <= b ? m >= a && m < b : m >= a || m < b;
}

class Awareness {
  constructor({ settings, dir, petSend, systemNotify, isPetVisible, openChat }) {
    this.settings = settings; this.petSend = petSend; this.systemNotify = systemNotify;
    this.isPetVisible = isPetVisible; this.openChat = openChat;
    this.file = path.join(dir, 'watch-state.json');
    try { this.store = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { this.store = {}; }
    this.store.aiusage ||= {}; this.store.system ||= {};
    this.queue = []; this.sent = []; this.lastAt = 0; this.recent = [];
    this.aiusage = new AiUsage({ store: this.store.aiusage, emit: (e) => this.push(e) });
    this.agents = new AgentWatch({ emit: (e) => this.push(e) });
    this.others = new OtherAgentWatch({ emit: (e) => this.push(e) });
    this.system = new SystemWatch({ store: this.store.system, emit: (e) => this.push(e) });
    this.saveTimer = setInterval(() => this.save(), 120_000);
  }

  /** (Re)apply settings: start or stop each watcher. */
  apply(s) {
    const a = s.awareness || {};
    const toggle = (w, on, cfg) => { if (on) { if (!w._on) { w._on = true; w.start(cfg); } else w.configure(cfg); } else if (w._on) { w._on = false; w.stop(); } };
    toggle(this.aiusage, a.aiUsage?.enabled !== false, a.aiUsage || {});   // ai-usage (D-Bus or its cache file) or Codex logs
    toggle(this.agents, a.agents?.enabled !== false && (a.agents?.claude !== false || a.agents?.codex !== false), a.agents || {});
    toggle(this.others, a.agents?.enabled !== false && a.agents?.others !== false, a.agents || {});
    toggle(this.system, a.system?.enabled !== false, a.system || {});
    this.scheduleChatter(a.chatter, false);
  }

  stop() {
    for (const w of [this.aiusage, this.agents, this.others, this.system]) if (w._on) { w._on = false; w.stop(); }
    clearTimeout(this.chatTimer); clearTimeout(this.drainTimer); clearInterval(this.saveTimer);
    this.save(true);
  }

  save(force = false) {
    if (!force && !this.store.aiusage.dirty && !this.store.system.dirty) return;
    delete this.store.aiusage.dirty; delete this.store.system.dirty;
    try { fs.writeFileSync(this.file, JSON.stringify(this.store)); } catch {}
  }

  status() {
    return {
      aiusage: this.aiusage._on ? this.aiusage.status : 'off',
      aiusageSource: this.aiusage._on ? this.aiusage.source : '',
      usage: this.aiusage._on && this.aiusage.status === 'ok' ? this.aiusage.summary() : '',
      agents: this.agents._on ? this.agents.status() : null,
      others: this.others._on ? this.others.status() : null,
      reboot: this.system.rebootReasons().map(r => r.text),
    };
  }

  // ---- events -> words ----------------------------------------------------------------
  word(e) {
    switch (e.kind) {
      case 'limit': {
        const full = e.threshold >= 100;
        return {
          level: e.level, sound: full ? 'error' : e.level === 'crit' ? 'approval' : 'reminder',
          sign: e.level === 'crit' ? { kind: 'warn', text: full ? 'Limit doldu' : `Limit %${Math.round(e.used)}`, sub: `${e.account} ${e.window}` } : null,
          text: full ? `${e.account} ${e.window} limitin doldu 😿 Sıfırlanma: ${when(e.reset)}.`
            : `${e.account} ${e.window} limitin %${Math.round(e.used)} oldu, ${span(e.inSec)} sonra sıfırlanacak.${e.level === 'crit' ? ' Önemli işleri öne alalım!' : ''}`,
          notifyTitle: full ? 'Kullanım limiti doldu' : 'Kullanım limiti yaklaşıyor',
        };
      }
      case 'pace':
        return { level: 'warn', sound: 'reminder', text: `Bu hızla ${e.account} ${e.window} limitin ${when(e.exhausts)} civarı dolacak, sıfırlanmadan önce (şu an %${Math.round(e.used)}). Biraz yavaşlayalım mı?` };
      case 'reset':
        return { level: 'good', sound: 'giggle', text: `Müjde! ${e.account} ${e.window} limitin sıfırlandı (%${Math.round(e.was)} doluydu) 🎉` };
      case 'stale':
        return { level: 'info', text: `${e.account} kullanım verisi bir süredir güncellenmiyor, oturumun düşmüş olabilir.` };
      case 'agent-done': {
        // state: done (exact marker), error, question (asks you a question), plan (waits for its
        // plan to be approved), waiting (asks you something else: an approval…), stopped (the log
        // went quiet and its format doesn't say which: finished, or waiting for you)
        const who = AGENT[e.agent] || e.name || e.agent, short = SHORT[e.agent] || e.short || who, cfg = this.settings.get().awareness?.agents || {};
        const st = e.state || 'done';
        const dur = e.durationMs >= 60_000 ? ` (${span(e.durationMs / 1000)} sürdü)` : '';
        const where = e.project ? ` "${e.project}" projesinde` : '';
        let text = {
          done: `${who}${where} işini bitirdi${dur}.`,
          error: `${who}${where} bir hatayla durdu${dur}.`,
          waiting: `${who}${where} senden bir yanıt ya da onay bekliyor.`,
          question: `${who}${where} sana bir soru soruyor.`,
          plan: `${who}${where} planını hazırladı, onayını bekliyor.`,
          stopped: `${who}${where} durdu${dur}: işini bitirdi ya da senden bir şey bekliyor.`,
        }[st];
        if (e.text) text += st === 'plan' ? ` Plan: ${e.text}` : ` ${e.text}`;
        const hot = this.hotUsage(); if (hot) text += ` Bu arada ${hot}.`;
        const sign = { done: `${short} bitti!`, error: `${short} durdu`, waiting: `${short} bekliyor`, question: `${short} soruyor`, plan: `${short}: plan hazır`, stopped: `${short} durdu` }[st];
        const title = { done: `${who} işini bitirdi`, error: `${who} bir hatayla durdu`, waiting: `${who} seni bekliyor`, question: `${who} sana soru soruyor`, plan: `${who} plan onayını bekliyor`, stopped: `${who} durdu` }[st];
        const asks = st === 'waiting' || st === 'question' || st === 'plan';
        return {
          level: 'done', sound: st === 'error' ? 'error' : asks ? 'approval' : 'taskDone', text, style: cfg.style || 'sign',
          sign: { kind: st === 'error' ? 'error' : asks ? 'approval' : 'done', text: sign, sub: e.title || e.project || '' },
          notifyTitle: title, notifyBody: [e.title || e.project, e.text].filter(Boolean).join('\n'), systemToo: !!cfg.system,
        };
      }
      case 'cpu': {
        const top = e.top?.[0];
        return { level: 'warn', sound: 'reminder', text: `İşlemci birkaç dakikadır %${Math.round(e.busy * 100)} dolu${top ? `; en çok ${top.name} çalışıyor (${cores(top.cores)})` : ''}. Fanlar coştu 🥵` };
      }
      case 'cpu-hog':
        return { level: 'info', text: `${e.app.name} ${e.minutes} dakikadır ${e.app.cores.toFixed(1).replace('.', ',')} çekirdeği meşgul ediyor. Takılmış olabilir mi? 🤔` };
      case 'ram': {
        const top = (e.top || []).slice(0, 2).map(a => `${a.name} ${gb(a.rss)}`).join(', ');
        return { level: e.level, sound: e.level === 'crit' ? 'approval' : 'reminder', sign: e.level === 'crit' ? { kind: 'warn', text: 'Bellek az!', sub: `${gb(e.avail)} boş` } : null,
          text: `Bellek azaldı: ${gb(e.total)} belleğin sadece ${gb(e.avail)} kadarı boş.${top ? ` En çok yer kaplayanlar: ${top}.` : ''}`, notifyTitle: 'Bellek azaldı' };
      }
      case 'swap':
        return { level: 'info', text: `Takas alanında (swap) ${gb(e.used)} veri var, sistem yer yer yavaşlayabilir.` };
      case 'disk':
        return { level: e.level, sound: 'reminder', sign: e.level === 'crit' ? { kind: 'warn', text: 'Disk doluyor!', sub: `${gb(e.free)} boş` } : null,
          text: `${e.label[0].toUpperCase()}${e.label.slice(1)} doluyor: sadece ${gb(e.free)} boş yer kaldı. Biraz temizlik yapalım mı?`, notifyTitle: 'Disk doluyor' };
      case 'temp':
        return { level: e.level, sound: 'reminder', text: `İşlemci ${Math.round(e.temp)}°C'ye çıktı, epey ısındı! 🔥${e.top?.[0] ? ` En çok ${e.top[0].name} çalışıyor.` : ''}`, notifyTitle: 'İşlemci çok ısındı' };
      case 'throttle':
        return { level: e.level, sound: 'reminder', text: `İşlemci çok ısındı, macOS onu yavaşlatıyor (şu an tam hızın %${e.limit}'i) 🔥${e.top?.[0] ? ` En çok ${e.top[0].name} çalışıyor.` : ''} Biraz soluklanalım mı?`, notifyTitle: 'İşlemci ısındığı için yavaşladı' };
      case 'updates':
        return { level: 'info', sound: 'reminder', text: `Bekleyen sistem güncellemeleri var: ${e.names.join(', ')}. Uygun bir anda kurmanı öneririm; çoğu yeniden başlatma ister 🔄` };
      case 'reboot':
        return { level: 'warn', sound: 'reminder', text: `Güncellemeler yeniden başlatma bekliyor: ${e.reasons.map(r => r.text).join('; ')}. Uygun bir anda yeniden başlatmanı öneririm 🔄` };
      case 'uptime': {
        const d = Math.floor(e.days);
        return { level: 'info', text: pick([`Bilgisayar ${d} gündür hiç kapanmadı! Bir yeniden başlatma ikimize de iyi gelir 😴`, `${d} gündür aralıksız çalışıyoruz, makineye bir mola verelim mi? 🔄`]) };
      }
      default: return null;
    }
  }

  // "5 saatlik limit %86 dolu" when a usage window is running hot (for agent-done messages)
  hotUsage() {
    const st = this.aiusage.state; if (!this.aiusage._on || !st) return '';
    let best = null;
    for (const a of this.aiusage.accounts()) for (const w of a.windows || []) if (w.fresh && w.general && w.used >= 80 && w.used < 100 && (!best || w.used > best.used)) best = w;
    return best ? `${best.kind === 'session' ? '5 saatlik' : 'haftalık'} limit %${Math.round(best.used)} dolu` : '';
  }

  push(e) {
    const w = this.word(e); if (!w) return;
    w.at = Date.now(); w.kind = e.kind; w.cool = e.cool;
    this.queue.push(w);
    this.drain();
  }

  drain() {
    clearTimeout(this.drainTimer);
    if (!this.queue.length) return;
    const now = Date.now();
    this.queue = this.queue.filter(n => now - n.at < MAX_AGE[n.level] || (this.uncool(n), false));
    if (!this.queue.length) return;
    const wait = this.lastAt + MIN_GAP - now;
    if (wait > 0) { this.drainTimer = setTimeout(() => this.drain(), wait + 50); return; }
    this.queue.sort((a, b) => PRIO[b.level] - PRIO[a.level] || a.at - b.at);
    const n = this.queue.shift();
    this.deliver(n);
    if (this.queue.length) this.drainTimer = setTimeout(() => this.drain(), MIN_GAP + 50);
  }

  deliver(n) {
    const s = this.settings.get(), now = Date.now();
    const quiet = inQuiet(s.sounds?.quietHours);
    this.sent = this.sent.filter(t => now - t < 3600_000);
    const capped = n.level !== 'done' && n.level !== 'crit' && this.sent.length >= (Number(s.awareness?.maxPerHour) || 6);
    if (!n.force && (n.level === 'info' || n.level === 'good') && (quiet || capped)) { this.uncool(n); return; }
    const visible = this.isPetVisible();
    // the desktop notification: important things the panda can't show (hidden), or asked for
    const notify = (!visible && (n.level === 'crit' || n.level === 'done')) || (n.level === 'done' && n.systemToo);
    if (notify) this.systemNotify(`${s.general.name}: ${n.notifyTitle || 'haber'}`, n.notifyBody || n.text, n.level === 'done' ? null : () => this.openChat());
    if (!visible) { if (!notify) this.uncool(n); return; }
    this.lastAt = now;
    if (n.level !== 'done' && !n.force) this.sent.push(now);
    this.petSend({ type: 'notice', level: n.level, kind: n.kind, text: n.text, sign: n.sign || null, style: n.style || '', sound: quiet ? null : (n.sound || null), chatter: !!n.chatter, force: !!n.force });
  }

  // a system alert that was not shown: let the watcher raise it again later
  uncool(n) {
    const c = this.store.system.cool;
    if (n.cool && c?.[n.cool]) { delete c[n.cool]; this.store.system.dirty = true; }
  }

  // ---- idle chatter ---------------------------------------------------------------------
  scheduleChatter(cfg, fired) {
    clearTimeout(this.chatTimer);
    if (!cfg || cfg.enabled === false) return;
    const [a, b] = { rare: [90, 180], sometimes: [40, 90], often: [15, 35] }[cfg.every] || [40, 90];
    const first = !fired && !this.chatStarted; this.chatStarted = true;
    const min = first ? Math.min(a, 20) : a;
    this.chatTimer = setTimeout(() => { this.chatter(); this.scheduleChatter(this.settings.get().awareness?.chatter, true); }, rand(min, first ? Math.min(b, 40) : b) * 60_000);
  }

  chatLine(topic) {
    const c = this.settings.get().awareness?.chatter || {};
    const topics = topic ? [topic] : ['usage', 'system', 'fun'].filter(t => c[t] !== false);
    const pools = [];
    for (const t of topics) {
      let lines = [];
      if (t === 'usage' && this.aiusage._on) lines = this.aiusage.facts();
      if (t === 'system') lines = this.systemFacts();
      if (t === 'fun') lines = this.funLines();
      lines = lines.filter(l => !this.recent.includes(l));
      if (lines.length) pools.push(lines);
    }
    if (!pools.length) return '';
    const line = pick(pick(pools));
    this.recent.push(line); if (this.recent.length > 12) this.recent.shift();
    return line;
  }

  chatter(topic) {
    if (!this.isPetVisible()) return false;
    const line = this.chatLine(topic); if (!line) return false;
    this.queue.push({ level: 'info', kind: 'chatter', chatter: true, text: line, at: Date.now() });
    this.drain();
    return true;
  }

  systemFacts() {
    const out = [], l = this.system.last;
    const days = os.uptime() / 86400;
    if (days >= 2) out.push(`Bilgisayar ${Math.floor(days)} gündür açık. Ben de o kadar zamandır uyanığım sayılır 😄`);
    if (l) {
      const m = l.byMem?.[0]; if (m && m.rss > 2 * 2 ** 30) out.push(`Şu an belleği en çok ${m.name} kullanıyor: yaklaşık ${gb(m.rss)}.`);
      const c = l.byCpu?.[0]; if (c && c.cores >= 1) out.push(`Şu sıralar en çok ${c.name} çalışıyor (${cores(c.cores)}).`);
      if (l.busy != null && l.busy < 0.15) out.push(`Sistem sakin, işlemci kullanımı sadece %${Math.round(l.busy * 100)}. Kafa dinliyor 😌`);
      if (l.temp) out.push(l.temp < 60 ? `İşlemci ${Math.round(l.temp)}°C, serin serin çalışıyor 🌡️` : `İşlemci ${Math.round(l.temp)}°C, biraz ılık 🌡️`);
      if (l.mem?.MemTotal) out.push(`Belleğin ${gb(l.mem.MemAvailable)} kadarı boş, ferah ferah!`);
    }
    try { const st = fs.statfsSync(os.homedir()); out.push(`Diskte ${gb(st.bavail * st.bsize)} boş yer var.`); } catch {}
    return out;
  }

  funLines() {
    const h = new Date().getHours(), name = this.settings.get().general.userName;
    const hi = name ? `${name}, ` : '';
    const out = ['Su içmeyi unutma 💧', 'Göz molası: 20 saniye uzağa bak 👀', 'Omuzlarını bir gevşet, ben de esniyorum 🙆', 'Bambu molası verelim mi? 🎋',
      'Dik otur, pandalar bile düzgün oturur 🐼', 'Kaydettin mi? Ctrl+S her zaman dostumuzdur 💾', `${hi}bugün harika gidiyorsun!`, 'Bir şarkı açsak mı? 🎵', 'Arada bir ayağa kalkıp gerinmek iyi gelir 🤸'];
    // just for fun; none of these says anything about what is on the screen
    out.push('Bugün hiç bambu yemedim. Yani… sadece üç tane 🎋', 'Pandalar günde 14 saat yemek yer. Bu konuda çok çalışkanım.',
      'Ben siyah-beyaz bir ayıyım, fotoğraf filtresi değil 📸', 'Çalışırken ben de buradayım. Moral desteği 🐼',
      'Yanaklarımı sıkmak serbest, ama nazik ol 😊', 'Atkım var, üşümem. Ama bir bambu çayına hayır demem ☕',
      'Kendi kendime konuşuyorum… yok yok, seninle konuşuyorum!', 'Biliyor muydun? Pandalar zıplayabilir. Ben mesela çok zıplarım.',
      'Bambu fiyatları yine artmış… şaka şaka, bedava 🎋', 'Ayaklarımı gıdıklama. Ciddiyim. Hihi.',
      'Bir gün o pencerenin en tepesine çıkacağım 🧗', 'Kuşlar beni çok seviyor. Ben de onları yakalamayı 🐦');
    if (this.settings.get().behavior?.games !== false) out.push('Top oynayalım mı? Sağ tık → Oyna → Top sektirme 🏐', 'Ce-ee oynayalım mı? Sağ tık menüsünde var 🙈');
    if (h >= 6 && h < 10) out.push(`${hi}günaydın! Kahven hazır mı? ☕`);
    if (h >= 12 && h < 14) out.push('Öğle yemeği vakti geldi mi? 🍜');
    if (h >= 17 && h < 19) out.push('Akşam oluyor, bugünlük yeter mi? 🌇');
    if (h >= 0 && h < 5) out.push('Saat epey geç oldu, uyusak mı? 😴', 'Gece kuşu musun? Ben uykuluyum 🌙');
    return out;
  }

  /** From the settings page: "say something now" / "tell me the usage". */
  test(what) {
    if (!this.isPetVisible()) return { error: 'Panda şu an gizli.' };
    const text = what === 'usage' ? (this.aiusage._on ? this.aiusage.summary() : 'ai-usage takibi kapalı.') : this.chatLine();
    if (!text) return { error: 'Şu an söyleyecek bir şey bulamadım.' };
    this.deliver({ level: 'info', kind: what === 'usage' ? 'usage' : 'chatter', chatter: what !== 'usage', text, force: true });
    return { ok: true };
  }
}

module.exports = { Awareness, inQuiet };
