// Settings store: JSON in userData, deep-merged over defaults. API keys live in a
// separate file encrypted with Electron safeStorage (KWallet / libsecret, Windows DPAPI, macOS Keychain).
const { app, safeStorage } = require('electron');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { EventEmitter } = require('events');

const HOME = os.homedir();

function existingFolders(list) {
  // the OS's own Documents/Desktop/Downloads too (on Windows they may live under OneDrive)
  const own = ['documents', 'desktop', 'downloads'].map(k => { try { return app.getPath(k); } catch { return null; } }).filter(Boolean);
  const all = [...list.map(p => path.join(HOME, p)), ...own];
  const seen = new Set();
  return all.filter(p => { const k = path.resolve(p).toLowerCase(); if (seen.has(k)) return false; seen.add(k); try { return fs.statSync(p).isDirectory(); } catch { return false; } });
}

const DEFAULTS = {
  version: 1,
  general: {
    name: 'Pofuduk',
    nickname: 'Pofi',
    userName: '',
    language: 'tr',
    alwaysOnTop: true,
    scale: 1.0,
    autostart: false,
    shortcutChat: 'Control+Alt+P',
    keepHistory: true,
  },
  // new versions from GitHub (src/main/updater.js): check: look for them; announced: the last
  // version the panda told about
  updates: { check: true, announced: '' },
  // the anonymous usage count (src/main/usage.js): count: send it; id: the random install id,
  // made on the first send; day: the UTC day of the last ping that went through
  usage: { count: true, id: '', day: '' },
  appearance: {
    // one item per place: head (cap | crown | headphones | flower | bow | leaf), face (glasses |
    // sunglasses), neck (scarf | bowtie); 'none' leaves it empty. The cap and the scarf carry the
    // fixed "mozaik_panda" lettering while brandText is on (it can be turned off, not changed).
    accessories: { head: 'none', face: 'none', neck: 'scarf' },
    brandText: true,
    blush: true,
    outline: true,
    quality: 'balanced',      // saver | balanced | smooth
    gpu: 'igpu',              // igpu | system | software  (restart required)
  },
  behavior: {
    wander: true,
    wanderArea: 'bottom',     // bottom | anywhere
    activity: 'normal',       // calm | normal | playful
    sleepAfterMin: 10,
    nightSleep: true,
    gravity: false,
    shakeSensitivity: 'normal', // low | normal | high
    windowSeats: true,        // lands and sits on other windows' top edges
    windowVisits: true,       // now and then jumps onto one by itself
    visitors: true,           // a bird flies by, a butterfly lands on its nose, snow in winter
    games: true,              // the games under "Oyna" (ball, bird hunt, peekaboo)
  },
  model: {
    active: 'ollama',
    providers: [
      { id: 'ollama', name: 'Ollama (yerel)', type: 'ollama', baseUrl: 'http://127.0.0.1:11434', model: 'qwen2.5-coder:14b', contextLength: 16384, think: 'auto' },
      { id: 'anthropic', name: 'Claude (Anthropic)', type: 'anthropic', baseUrl: '', model: 'claude-opus-5-5', effort: 'medium', fallbacks: true },
      // subscriptions the user is signed in to, through the official command-line tools; each
      // starts on its cheapest, fastest model (Codex: empty = its newest fast, cheap model)
      { id: 'claude-code', name: 'Claude aboneliği (Claude Code)', type: 'claude-code', model: 'haiku', effort: 'low', binPath: '' },
      { id: 'codex', name: 'ChatGPT aboneliği (Codex)', type: 'codex', model: '', effort: 'low', binPath: '' },
      { id: 'gemini', name: 'Gemini aboneliği (Gemini CLI)', type: 'gemini', model: 'flash-lite', binPath: '' },
      { id: 'omniroute', name: 'OmniRoute', type: 'openai', baseUrl: 'http://127.0.0.1:20128/v1', model: '' },
      { id: 'lmstudio', name: 'LM Studio', type: 'openai', baseUrl: 'http://127.0.0.1:1234/v1', model: '' },
      { id: 'openai', name: 'OpenAI', type: 'openai', baseUrl: 'https://api.openai.com/v1', model: '' },
    ],
    maxSteps: 20,
    customInstructions: '',
  },
  permissions: {
    tools: {
      run_command: 'ask',
      write_file: 'ask',
      open_target: 'ask',
      web_fetch: 'ask',
      clipboard_read: 'ask',
      clipboard_write: 'ask',
      read_file: 'auto',
      list_dir: 'auto',
      find_files: 'auto',
      system_info: 'auto',
      notify: 'auto',
      set_timer: 'auto',
      panda_action: 'auto',
      ai_usage: 'auto',
      top_processes: 'auto',
    },
    allowedFolders: existingFolders(['Projeler', 'Belgeler', 'Masaüstü', 'İndirilenler', 'Documents', 'Desktop', 'Downloads']),
    outsideFolders: 'ask',    // ask | deny
    blockPrivateNetwork: true,
    commandTimeoutSec: 120,
    backupBeforeWrite: true,
  },
  notifications: {
    sign: true,
    banner: false,
    system: true,
    sound: true,
    onlyWhenAway: true,
    approvalAlert: true,
    bannerSeconds: 7,
  },
  // Pofuduk keeps an eye on things and reacts: AI usage limits (the ai-usage app), AI coding
  // agents finishing their work, system health, and a word now and then.
  awareness: {
    aiUsage: { enabled: true, levels: [80, 95], pace: true, resets: true, stale: true, onlyIncluded: false },
    agents: { enabled: true, claude: true, codex: true, others: true, asks: true, minSeconds: 60, style: 'sign', system: false },
    system: { enabled: true, cpu: true, ram: true, disk: true, temp: true, updates: true, uptime: true, uptimeDays: 7 },
    chatter: { enabled: true, every: 'sometimes', usage: true, system: true, fun: true },
    maxPerHour: 6,
  },
  sounds: {
    enabled: true,
    volume: 0.6,
    babble: true,
    babblePitch: 1.0,
    events: { click: true, pet: true, dizzy: true, sleep: true, taskDone: true, error: true, approval: true },
    taskDone: 'tada',         // tada | chime | bell | custom
    customTaskDoneFile: '',
    quietHours: { enabled: false, from: '23:00', to: '08:00' },
  },
  voice: {
    sttUrl: 'auto',           // auto = discover a running whisper.cpp server
    sttLanguage: 'tr',
    autoSend: true,
    tts: 'babble',            // babble | off | piper | openai
    piperBin: '',
    piperModel: '',
    ttsUrl: '',
    ttsModel: 'tts-1',
    ttsVoice: 'nova',
  },
  pet: { x: null, y: null, chatPinned: false },
};

const SECRET_FILE = 'secrets.json';

function isPlainObject(v) { return v && typeof v === 'object' && !Array.isArray(v); }

function deepMerge(base, over) {
  if (!isPlainObject(base) || !isPlainObject(over)) return over === undefined ? base : over;
  const out = { ...base };
  for (const k of Object.keys(over)) {
    out[k] = isPlainObject(base[k]) && isPlainObject(over[k]) ? deepMerge(base[k], over[k]) : over[k];
  }
  return out;
}

class Settings extends EventEmitter {
  constructor() {
    super();
    this.dir = app.getPath('userData');
    this.file = path.join(this.dir, 'settings.json');
    this.data = structuredClone(DEFAULTS);
    this.secrets = {};
    this._saveTimer = null;
  }

  load() {
    fs.mkdirSync(this.dir, { recursive: true });
    this.firstRun = !fs.existsSync(this.file);
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      this.data = deepMerge(structuredClone(DEFAULTS), raw);
      // 0.1.2 and before had a single accessory: it moves to its place
      const a = this.data.appearance, old = a.accessory;
      if (old !== undefined) {
        // 0.1.2 had one item: a bow or a leaf stays on the head, and everyone gets the scarf
        // (it can be taken off in the settings)
        if (!raw.appearance?.accessories) a.accessories = { head: old === 'bow' || old === 'leaf' ? old : 'none', face: 'none', neck: 'scarf' };
        delete a.accessory;
      }
      // keep providers that exist in defaults even if the saved list predates them, each in its
      // place in the default order (after the default that comes before it)
      const list = this.data.model.providers;
      DEFAULTS.model.providers.forEach((p, i) => {
        if (list.some(x => x.id === p.id)) return;
        const after = i ? list.findIndex(x => x.id === DEFAULTS.model.providers[i - 1].id) : -1;
        list.splice(after >= 0 ? after + 1 : (i ? list.length : 0), 0, structuredClone(p));
      });
    } catch { /* first run */ }
    try { this.secrets = JSON.parse(fs.readFileSync(path.join(this.dir, SECRET_FILE), 'utf8')); } catch { this.secrets = {}; }
    return this;
  }

  get() { return this.data; }

  /** Patch with a partial object; arrays are replaced, objects merged. */
  set(patch) {
    if (!isPlainObject(patch)) throw new Error('settings patch must be an object');
    const before = this.data;
    this.data = deepMerge(this.data, patch);
    this._scheduleSave();
    this.emit('change', this.data, before, patch);
    return this.data;
  }

  _scheduleSave() {
    clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => this.flush(), 300);
  }

  flush() {
    clearTimeout(this._saveTimer);
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }

  // ---- secrets -------------------------------------------------------------
  // Only the async safeStorage API is used, and only when a key is saved or needed:
  // touching the keyring at startup can block on a KWallet prompt.
  secretBackend() { return this._backend || null; }
  async setSecret(id, value) {
    if (!value) { delete this.secrets[id]; }
    else {
      let ok = false;
      try { ok = await safeStorage.isAsyncEncryptionAvailable(); } catch {}
      this._backend = (() => { try { return safeStorage.getSelectedStorageBackend(); } catch { return 'unknown'; } })();
      if (ok && this._backend !== 'basic_text') this.secrets[id] = { enc: (await safeStorage.encryptStringAsync(value)).toString('base64') };
      else this.secrets[id] = { plain: value };
    }
    const f = path.join(this.dir, SECRET_FILE);
    fs.writeFileSync(f + '.tmp', JSON.stringify(this.secrets), { mode: 0o600 });
    fs.renameSync(f + '.tmp', f);
    this.emit('change', this.data, this.data, {});
  }
  async getSecret(id) {
    const s = this.secrets[id];
    if (!s) return '';
    if (s.plain) return s.plain;
    try { const r = await safeStorage.decryptStringAsync(Buffer.from(s.enc, 'base64')); return typeof r === 'string' ? r : r.result; } catch { return ''; }
  }
  hasSecret(id) { return !!this.secrets[id]; }
  secretIsEncrypted(id) { return !!this.secrets[id]?.enc; }

  /** What renderers may see: settings without secrets, plus key presence flags. */
  publicView() {
    const d = structuredClone(this.data);
    for (const p of d.model.providers) { p.hasKey = this.hasSecret(p.id); p.keyEncrypted = this.secretIsEncrypted(p.id); }
    d._meta = { secretBackend: this.secretBackend(), home: HOME, dataDir: this.dir, sttKey: this.hasSecret('stt'), ttsKey: this.hasSecret('tts') };
    return d;
  }

  activeProvider() {
    const m = this.data.model;
    return m.providers.find(p => p.id === m.active) || m.providers[0];
  }
}

module.exports = { Settings, DEFAULTS, deepMerge, HOME };
