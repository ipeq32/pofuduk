// Notices when an AI coding agent (Claude Code, Codex) finishes a turn, by reading the session
// logs those tools already write. Read only, nothing is configured in the tools themselves.
//
//   Claude Code: ~/.claude/projects/<project>/<session>.jsonl, a {"type":"system",
//                "subtype":"turn_duration"} line at the end of every turn (+ "ai-title" lines).
//                Sessions of the Code tab of the Claude desktop app are written to the same place
//                ("entrypoint":"claude-desktop") but without turn_duration: there a turn ends with
//                an assistant message whose stop_reason is "end_turn", and is reported once the log
//                has stayed without a new message for a few seconds. Logs of programs that drive
//                Claude Code ("entrypoint":"sdk-…", Pofuduk's own brain among them) are not reported.
//   Codex:       ~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl, an event_msg "task_complete"
//
// Logs can be hundreds of MB, so files are tailed: only bytes appended after we first saw a
// file are read, and a line is JSON-parsed only after a cheap substring match.
const fs = require('fs');
const path = require('path');
const os = require('os');

const MAX_CHUNK = 8 * 1024 * 1024;
const STALE_MS = 3 * 60 * 1000;
const END_QUIET_MS = 4000;      // end_turn without a following message for this long: the turn is over

function firstSentence(s, max = 150) {
  s = String(s || '').replace(/```[\s\S]*?```/g, ' ').replace(/[*_`#>|]+/g, '').replace(/\s+/g, ' ').trim();
  const m = s.match(/^.{12,}?[.!?](\s|$)/);
  let out = m ? m[0].trim() : s;
  if (out.length > max) out = out.slice(0, out.lastIndexOf(' ', max - 1) > max * 0.5 ? out.lastIndexOf(' ', max - 1) : max - 1) + '…';
  return out;
}
function assistantText(line) {
  try {
    const d = JSON.parse(line); const c = d.message?.content;
    if (!Array.isArray(c)) return typeof c === 'string' ? c : '';
    const texts = c.filter(x => x?.type === 'text' && x.text).map(x => x.text);
    return texts[texts.length - 1] || '';
  } catch { return ''; }
}

class AgentWatch {
  constructor({ emit, claudeDir, codexDir }) {
    this.emit = emit;
    this.claudeDir = claudeDir || process.env.POFUDUK_CLAUDE_DIR || path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects');
    this.codexDir = codexDir || process.env.POFUDUK_CODEX_DIR || path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'sessions');
    this.watchers = new Map();   // dir -> FSWatcher
    this.files = new Map();      // file -> { off, title, cwd, lastText }
    this.timers = new Map();     // file -> debounce timer
    this.cfg = {};
    this.startedAt = Date.now();
    this.lastDone = null;
  }

  start(cfg) {
    this.cfg = cfg; this.startedAt = Date.now();
    this.rescan();
    this.rescanTimer = setInterval(() => this.rescan(), 10 * 60 * 1000);
  }
  configure(cfg) { this.cfg = cfg; this.rescan(); }
  stop() {
    clearInterval(this.rescanTimer); this.rescanTimer = null;
    for (const w of this.watchers.values()) try { w.close(); } catch {}
    for (const t of this.timers.values()) clearTimeout(t);
    for (const f of this.files.values()) clearTimeout(f.pending);
    this.watchers.clear(); this.timers.clear(); this.files.clear();
  }
  status() {
    return {
      claude: fs.existsSync(this.claudeDir), codex: fs.existsSync(this.codexDir),
      watching: this.watchers.size, lastDone: this.lastDone,
    };
  }

  // ---- which directories to watch ------------------------------------------------------
  rescan() {
    const want = new Map();
    if (this.cfg.claude !== false && fs.existsSync(this.claudeDir)) {
      want.set(this.claudeDir, 'root');
      for (const d of safeDirs(this.claudeDir)) want.set(d, 'claude');
    }
    if (this.cfg.codex !== false && fs.existsSync(this.codexDir)) {
      // a session keeps writing into the folder of the day it started: watch the last 10 days
      for (let i = 0; i < 10; i++) {
        const d = new Date(Date.now() - i * 864e5);
        const dir = path.join(this.codexDir, String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0'));
        if (fs.existsSync(dir)) want.set(dir, 'codex');
      }
      const now = new Date();
      for (const dir of [this.codexDir, path.join(this.codexDir, String(now.getFullYear())), path.join(this.codexDir, String(now.getFullYear()), String(now.getMonth() + 1).padStart(2, '0'))]) if (fs.existsSync(dir)) want.set(dir, want.get(dir) || 'root');
    }
    for (const [dir, w] of this.watchers) if (!want.has(dir)) { try { w.close(); } catch {} this.watchers.delete(dir); }
    for (const [dir, kind] of want) {
      if (this.watchers.has(dir)) continue;
      try {
        const w = fs.watch(dir, { persistent: false }, (ev, name) => this.onFsEvent(dir, kind, ev, name));
        w.on('error', () => { try { w.close(); } catch {} this.watchers.delete(dir); });
        this.watchers.set(dir, w);
        if (kind !== 'root') this.prime(dir, kind);
      } catch { /* unreadable dir: skip */ }
    }
  }

  // Remember where each existing log ends, so the next append is read from there (a log we only
  // met through its first change event would otherwise skip the lines that caused it). Logs that
  // appeared after we started are read from their beginning.
  prime(dir, kind) {
    let names; try { names = fs.readdirSync(dir); } catch { return; }
    for (const name of names) {
      if (!name.endsWith('.jsonl')) continue;
      const file = path.join(dir, name);
      if (this.files.has(file)) continue;
      let st; try { st = fs.statSync(file); } catch { continue; }
      const fresh = (st.birthtimeMs || st.ctimeMs) > this.startedAt;
      this.files.set(file, { off: fresh ? 0 : st.size });
      if (fresh) this.readNew(file, kind).catch(() => {});
    }
  }

  onFsEvent(dir, kind, ev, name) {
    if (!name) return;
    if (kind === 'root') { clearTimeout(this.rescanSoon); this.rescanSoon = setTimeout(() => this.rescan(), 1500); return; }
    if (!name.endsWith('.jsonl')) return;
    const file = path.join(dir, name);
    clearTimeout(this.timers.get(file));
    this.timers.set(file, setTimeout(() => { this.timers.delete(file); this.readNew(file, kind).catch(() => {}); }, 500));
  }

  // ---- tail a log ------------------------------------------------------------------------
  async readNew(file, kind) {
    let st; try { st = await fs.promises.stat(file); } catch { this.files.delete(file); return; }
    let f = this.files.get(file);
    if (!f) {
      // a log created after we started is read from its start; an older one from its end
      f = { off: (st.birthtimeMs || st.ctimeMs) > this.startedAt ? 0 : st.size };
      this.files.set(file, f);
      if (f.off === st.size) return;
    }
    if (kind === 'codex' && !f.cwd && !f.triedCwd) { f.triedCwd = true; f.cwd = await readCodexCwd(file); }
    if (st.size < f.off) f.off = 0;
    if (st.size === f.off) return;
    let start = f.off, skipFirst = false;
    if (st.size - start > MAX_CHUNK) { start = st.size - MAX_CHUNK; skipFirst = true; }
    const fh = await fs.promises.open(file, 'r');
    let buf;
    try { buf = Buffer.alloc(st.size - start); await fh.read(buf, 0, buf.length, start); } finally { await fh.close(); }
    const nl = buf.lastIndexOf(10);
    if (nl < 0) return;                       // half a line: wait for the rest
    f.off = start + nl + 1;
    const lines = buf.subarray(0, nl).toString('utf8').split('\n');
    if (skipFirst) lines.shift();
    if (kind === 'claude') this.scanClaude(file, f, lines); else this.scanCodex(file, f, lines);
  }

  scanClaude(file, f, lines) {
    for (const line of lines) {
      if (line.includes('"turn_duration"')) {
        let d; try { d = JSON.parse(line); } catch { continue; }
        if (d.type !== 'system' || d.subtype !== 'turn_duration' || d.isSidechain) continue;
        f.exact = true; clearTimeout(f.pending); f.pending = null;   // this log marks its turns itself
        this.finished({ agent: 'claude', title: f.title, cwd: d.cwd, durationMs: Number(d.durationMs) || 0, at: Date.parse(d.timestamp) || Date.now(), text: f.lastText ? firstSentence(assistantText(f.lastText)) : '' });
        f.lastText = null; f.turnStart = null;
      } else if (line.includes('"ai-title"') || line.includes('"custom-title"')) {
        try {
          const d = JSON.parse(line);
          if (d.type === 'custom-title' && d.customTitle) { f.title = String(d.customTitle); f.named = true; }
          else if (d.type === 'ai-title' && d.aiTitle && !f.named) f.title = String(d.aiTitle);
        } catch {}
      } else if ((line.includes('"type":"assistant"') || line.includes('"type":"user"')) && !line.includes('"isSidechain":true')) {
        // any new message means the turn went on (a tool result, a queued prompt): no "done" yet
        if (f.pending) { clearTimeout(f.pending); f.pending = null; }
        if (line.includes('"type":"user"')) {
          if (!f.turnStart && !line.includes('"toolUseResult"')) {
            try { const d = JSON.parse(line); if (d.type === 'user') f.turnStart = Date.parse(d.timestamp) || null; } catch {}
          }
          continue;
        }
        if (line.includes('"type":"text"')) f.lastText = line;   // parsed only if this turn turns out to be the last
        if (!f.exact && line.includes('"end_turn"') && line.includes('"entrypoint":"') && !/"entrypoint":"(cli|sdk[^"]*)"/.test(line)) this.endTurn(f, line);
      }
    }
  }

  // A turn of a front end that writes no turn_duration (the desktop app's Code tab).
  endTurn(f, line) {
    let d; try { d = JSON.parse(line); } catch { return; }
    if (d.type !== 'assistant' || d.isSidechain || d.message?.stop_reason !== 'end_turn') return;
    const at = Date.parse(d.timestamp) || Date.now();
    const ev = { agent: 'claude', title: f.title, cwd: d.cwd, durationMs: f.turnStart ? Math.max(0, at - f.turnStart) : 0, at, text: firstSentence(assistantText(line)) };
    // lastText and turnStart stay until the turn is really over: a turn_duration line may still
    // follow, or a stop hook may send Claude on, and then the turn keeps its start
    f.pending = setTimeout(() => { f.pending = null; f.turnStart = null; if (!f.exact) this.finished(ev); }, END_QUIET_MS);
  }

  scanCodex(file, f, lines) {
    for (const line of lines) {
      if (line.includes('"session_meta"') && !f.cwd) {
        try { const d = JSON.parse(line); if (d.payload?.cwd) f.cwd = d.payload.cwd; } catch {}
      } else if (line.includes('"task_complete"')) {
        let d; try { d = JSON.parse(line); } catch { continue; }
        const p = d.payload || {};
        if (d.type !== 'event_msg' || p.type !== 'task_complete') continue;
        const at = Number(p.completed_at) ? Number(p.completed_at) * 1000 : Date.parse(d.timestamp) || Date.now();
        this.finished({ agent: 'codex', title: '', cwd: f.cwd, durationMs: Number(p.duration_ms) || 0, at, text: firstSentence(p.last_agent_message) });
      }
    }
  }

  finished(ev) {
    if (Date.now() - ev.at > STALE_MS) return;                       // old news (e.g. a log read late)
    if (ev.durationMs < (Number(this.cfg.minSeconds) || 0) * 1000) return;   // you were probably watching
    const project = ev.cwd ? path.basename(ev.cwd) : '';
    this.lastDone = { agent: ev.agent, project, at: Date.now() };
    this.emit({ kind: 'agent-done', level: 'done', agent: ev.agent, project, title: ev.title || '', durationMs: ev.durationMs, text: ev.text || '' });
  }
}

function safeDirs(dir) {
  try { return fs.readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => path.join(dir, d.name)); } catch { return []; }
}
async function readCodexCwd(file) {
  // session_meta is the first line (it can be long: it carries the base instructions)
  try {
    const fh = await fs.promises.open(file, 'r');
    try {
      const buf = Buffer.alloc(256 * 1024); const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
      const s = buf.subarray(0, bytesRead).toString('utf8'); const m = s.match(/"cwd"\s*:\s*"((?:[^"\\]|\\.)*)"/);
      return m ? JSON.parse(`"${m[1]}"`) : '';
    } finally { await fh.close(); }
  } catch { return ''; }
}

module.exports = { AgentWatch, firstSentence };
