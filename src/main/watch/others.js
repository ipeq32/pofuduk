// "Done" notices for every other coding agent that keeps a local log: Gemini CLI, Qwen Code,
// Pi, Factory Droid, Kimi CLI, Copilot CLI, Amp, Codebuff, OpenCode, Kilo, Goose, Cline, Roo
// Code, Kilo Code, Cursor's CLI agent, Antigravity, Zed's agent panel, Xum (Mux) and Kode.
// (Claude Code and Codex have exact markers: agents.js.)
//
// How: the session files of each agent are listed once a minute (only ones touched in the last
// three days) and their size/mtime checked every few seconds. A file that was being written and
// then goes quiet marks the end of a burst of work. Its last record is then read where the
// format is known:
//   done     the agent answered and stopped (Pi stopReason "stop", Cline "completion_result"…)
//   waiting  it asks you something (Cline/Roo/Kilo "followup", "command"…)
//   busy     a tool call is still open: keep waiting, but not forever: after a few quiet
//            minutes it is reported as "stopped" (an approval prompt the log doesn't show)
//   null     format unknown (SQLite stores, unfamiliar lines): after a longer quiet spell it is
//            reported as "stopped" (finished, or waiting for you).
//   skip     you stopped it yourself (an interrupt or a rejected tool): nothing is reported
// A read may also return a key (the newest record's id): a burst that leaves the key where it was
// (a thread re-saved for a scroll, a log rewritten by a compaction) is not a new answer.
// Only Pi's markers were checked against real logs; Antigravity's follow peon-ping's watcher,
// which was checked against real transcripts; the others follow the agents' source code or
// ai-usage's parsers and fall back to "stopped" when a record doesn't match.
// Read only: no agent is configured, nothing is written into their folders.
const fs = require('fs');
const path = require('path');
const os = require('os');
const { firstSentence } = require('./agents');

const H = os.homedir();
const env = (k, d) => (process.env[k] ? path.resolve(process.env[k].replace(/^~(?=$|[\\/])/, H)) : d);
const XDG_DATA = env('XDG_DATA_HOME', path.join(H, '.local', 'share'));
const XDG_CONFIG = env('XDG_CONFIG_HOME', path.join(H, '.config'));
const EDITOR_HOME = process.platform === 'win32' ? env('APPDATA', path.join(H, 'AppData', 'Roaming'))
  : process.platform === 'darwin' ? path.join(H, 'Library', 'Application Support') : XDG_CONFIG;
const EDITORS = ['Code', 'Code - Insiders', 'VSCodium', 'Cursor', 'Windsurf', 'Trae', 'Kiro', 'Positron'];

const RECENT_MS = 3 * 864e5;     // files touched in the last three days are followed
const POLL_MS = 4000;
const QUIET_EXACT = 8000;        // known format: read the last record after this much quiet
const QUIET_GUESS = 25000;       // unknown format: call it "stopped" after this much quiet
const QUIET_BUSY = 180_000;      // "busy" this long without a write: stopped (or waiting for an approval)

// ---- listing helpers -------------------------------------------------------------------------
function dirs(p) { try { return fs.readdirSync(p, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => path.join(p, d.name)); } catch { return []; } }
function filesIn(p, test) { try { return fs.readdirSync(p, { withFileTypes: true }).filter(d => d.isFile() && test(d.name)).map(d => path.join(p, d.name)); } catch { return []; } }
const ext = (...xs) => (n) => xs.some(x => n.endsWith(x));

// ---- reading helpers ---------------------------------------------------------------------------
function readTail(file, bytes = 256 * 1024) {
  let fd; try {
    fd = fs.openSync(file, 'r'); const size = fs.fstatSync(fd).size; const n = Math.min(size, bytes);
    const buf = Buffer.alloc(n); fs.readSync(fd, buf, 0, n, size - n); return buf.toString('utf8');
  } catch { return ''; } finally { if (fd != null) try { fs.closeSync(fd); } catch {} }
}
function readHead(file, bytes = 64 * 1024) {
  let fd; try { fd = fs.openSync(file, 'r'); const buf = Buffer.alloc(bytes); const n = fs.readSync(fd, buf, 0, bytes, 0); return buf.subarray(0, n).toString('utf8'); }
  catch { return ''; } finally { if (fd != null) try { fs.closeSync(fd); } catch {} }
}
/** Last complete JSON lines of a JSONL file, newest first. */
function lastLines(file, max = 40, bytes = 256 * 1024) {
  const lines = readTail(file, bytes).split('\n'); lines.shift();   // the first may be cut
  const out = [];
  for (let i = lines.length - 1; i >= 0 && out.length < max; i--) { const l = lines[i].trim(); if (!l) continue; try { out.push(JSON.parse(l)); } catch {} }
  return out;
}
function readJson(file, maxBytes = 8 * 1024 * 1024) {
  try { if (fs.statSync(file).size > maxBytes) return null; return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}
const fileUrlPath = (u) => { try { return u.startsWith('file:') ? decodeURIComponent(new URL(u).pathname).replace(/^\/([A-Za-z]:)/, '$1') : u; } catch { return u; } };
const ZED_DATA = process.platform === 'darwin' ? path.join(H, 'Library', 'Application Support', 'Zed')
  : process.platform === 'win32' ? path.join(env('LOCALAPPDATA', path.join(H, 'AppData', 'Local')), 'Zed')
    : path.join(process.env.FLATPAK_XDG_DATA_HOME ? env('FLATPAK_XDG_DATA_HOME') : XDG_DATA, 'zed');
const ZED_LIMIT = 32 * 1024 * 1024;   // a decoded thread, as ai-usage caps it

/** Zed's threads.db, read only: the newest top-level thread (sub-agent threads have a parent_id). */
function zedNewest(file, withData) {
  let sqlite; try { sqlite = require('node:sqlite'); } catch { return null; }
  let db; try {
    db = new sqlite.DatabaseSync(file, { readOnly: true });
    const cols = withData ? 'id, updated_at, data_type, length(data) AS size, data' : 'id, updated_at';
    let row;
    try { row = db.prepare(`SELECT ${cols}${withData ? ', folder_paths' : ''} FROM threads WHERE parent_id IS NULL ORDER BY updated_at DESC LIMIT 1`).get(); }
    catch { row = db.prepare(`SELECT ${cols} FROM threads ORDER BY updated_at DESC LIMIT 1`).get(); }   // a database from before parent_id
    return row || null;
  } catch { return null; } finally { try { db?.close(); } catch {} }
}
function zedThread(row) {
  if (!row?.data || row.size > ZED_LIMIT) return null;
  try {
    const buf = Buffer.from(row.data);
    const json = row.data_type === 'zstd' ? require('zlib').zstdDecompressSync(buf, { maxOutputLength: ZED_LIMIT }).toString('utf8') : buf.toString('utf8');
    return JSON.parse(json);
  } catch { return null; }
}

// Kode writes these itself when you stop it or turn a tool down (packages/core/src/engine/messages/constants.ts)
const KODE_STOPPED = /^(\[Request interrupted by user|The user doesn't want to (take this action|proceed with this tool use))/;
// Antigravity's transcript record types for a tool's answer (peon-ping adapters/antigravity-watcher.py)
const AG_TOOL_RESULTS = new Set(['GENERIC', 'RUN_COMMAND', 'VIEW_FILE', 'LIST_DIRECTORY', 'GREP_SEARCH', 'CODE_ACTION', 'READ_URL_CONTENT', 'INVOKE_SUBAGENT', 'CHECKPOINT', 'SYSTEM_MESSAGE', 'CONVERSATION_HISTORY']);
const AG_ROOTS = () => [...new Set([process.env.ANTIGRAVITY_DIR ? env('ANTIGRAVITY_DIR') : path.join(H, '.gemini', 'antigravity'),
  path.join(H, '.gemini', 'antigravity-cli'), path.join(H, '.gemini', 'antigravity-ide')])];
function xumHomes() {
  const out = [];
  for (const k of ['XUM_ROOT', 'MUX_ROOT']) if (process.env[k] != null) { if (path.isAbsolute(env(k))) out.push(env(k)); break; }
  return out.concat(['.xum', '.mux', '.cmux'].map(d => path.join(H, d)));
}

const textOf = (c) => typeof c === 'string' ? c : Array.isArray(c) ? (c.filter(x => x && (x.type === 'text' || typeof x.text === 'string') && x.text).map(x => x.text).pop() || '') : '';

// ---- the agents ------------------------------------------------------------------------------
// files(): [{ file, stamp?: [extra files whose mtime counts too] }]
// read(file): { state: 'done'|'waiting'|'busy'|null, text?, cwd? }
const AGENTS = [
  {
    id: 'pi', name: 'Pi', short: 'Pi',
    files() { return dirs(path.join(env('PI_CODING_AGENT_DIR', path.join(H, '.pi', 'agent')), 'sessions')).flatMap(d => filesIn(d, ext('.jsonl'))); },
    read(file) {
      for (const r of lastLines(file)) {
        if (r.type !== 'message' || !r.message) continue;
        const m = r.message;
        if (m.role !== 'assistant') return { state: 'busy' };      // a tool result or your message: the model is up next
        const stop = m.stopReason;
        if (stop === 'toolUse') return { state: 'busy' };
        return { state: 'done', text: textOf(m.content), error: stop === 'error' || stop === 'aborted' };
      }
      return { state: null };
    },
    cwd(file) { try { return JSON.parse(readHead(file).split('\n')[0]).cwd || ''; } catch { return ''; } },
  },
  {
    id: 'gemini', name: 'Gemini CLI', short: 'Gemini',
    files() {
      const tmp = path.join(env('GEMINI_CLI_HOME', H), '.gemini', 'tmp');
      return dirs(tmp).flatMap(p => filesIn(path.join(p, 'chats'), ext('.jsonl', '.json')));   // chats/<parent>/… are subagents
    },
    read(file) {
      let msgs;
      if (file.endsWith('.json')) msgs = (readJson(file)?.messages || []).slice(-20).reverse();
      else msgs = lastLines(file).flatMap(r => r.messages ? [...r.messages].reverse() : r.$set?.messages ? [...r.$set.messages].reverse() : [r]);
      for (const m of msgs) {
        if (!m || !m.type || m.type === 'info') continue;
        if (m.type === 'gemini') return Array.isArray(m.toolCalls) && m.toolCalls.length ? { state: 'busy' } : { state: 'done', text: textOf(m.content) };
        if (m.type === 'error') return { state: 'done', error: true };
        return { state: 'busy' };
      }
      return { state: null };
    },
  },
  {
    id: 'qwen', name: 'Qwen Code', short: 'Qwen',
    files() {
      const roots = [process.env.QWEN_RUNTIME_DIR && env('QWEN_RUNTIME_DIR'), env('QWEN_HOME', path.join(H, '.qwen'))].filter(Boolean);
      return roots.flatMap(r => dirs(path.join(r, 'projects')).flatMap(p => filesIn(path.join(p, 'chats'), ext('.jsonl'))));
    },
    read(file) {
      for (const r of lastLines(file)) {
        if (r.isSidechain || !['assistant', 'user', 'tool_result'].includes(r.type)) continue;
        if (r.type !== 'assistant') return { state: 'busy', cwd: r.cwd };
        const parts = r.message?.parts || [];
        if (parts.some(p => p && p.functionCall)) return { state: 'busy', cwd: r.cwd };
        return { state: 'done', cwd: r.cwd, text: parts.filter(p => p && p.text && !p.thought).map(p => p.text).pop() || '' };
      }
      return { state: null };
    },
  },
  {
    id: 'droid', name: 'Factory Droid', short: 'Droid',
    files() {
      const root = path.join(H, '.factory', 'sessions');
      return [root, ...dirs(root)].flatMap(d => filesIn(d, ext('.jsonl')));
    },
    read(file) {
      for (const r of lastLines(file)) {
        const m = r.message || r; if (!m.role) continue;
        const c = Array.isArray(m.content) ? m.content : [];
        if (m.role !== 'assistant') return { state: 'busy' };
        if (c.some(x => x && x.type === 'tool_use')) return { state: 'busy' };
        return { state: 'done', text: textOf(m.content) };
      }
      return { state: null };
    },
    cwd(file) { try { return JSON.parse(readHead(file).split('\n')[0]).cwd || ''; } catch { return ''; } },
  },
  {
    id: 'kimi', name: 'Kimi CLI', short: 'Kimi',
    files() { return dirs(path.join(env('KIMI_SHARE_DIR', path.join(H, '.kimi')), 'sessions')).flatMap(g => dirs(g).map(s => path.join(s, 'wire.jsonl'))).filter(f => fs.existsSync(f)); },
    read(file) {
      for (const r of lastLines(file)) {
        const t = r.message?.type; if (!t || t === 'StatusUpdate' || t === 'SubagentEvent') continue;
        if (/TurnEnd/.test(t)) return { state: 'done' };
        if (/Approval(Request)?$/.test(t)) return { state: 'waiting' };
        if (/ToolCall|ToolResult|StepBegin|TurnBegin|Compaction/.test(t)) return { state: 'busy' };
        return { state: null };
      }
      return { state: null };
    },
  },
  {
    id: 'copilot', name: 'Copilot CLI', short: 'Copilot',
    files() { const home = env('COPILOT_HOME', path.join(H, '.copilot')); return dirs(path.join(home, 'session-state')).map(d => path.join(d, 'events.jsonl')).filter(f => fs.existsSync(f)); },
    read(file) {
      for (const r of lastLines(file)) {
        const t = String(r.type || ''); if (!t || /usage|model_change|info/.test(t)) continue;
        if (/turn_end|session\.idle|task_complete/.test(t)) return { state: 'done' };
        if (/permission|approval|confirm/.test(t)) return { state: 'waiting' };
        if (/tool|turn_start|user\.message|delta/.test(t)) return { state: 'busy' };
        return { state: null };
      }
      return { state: null };
    },
    cwd(file) { const m = readHead(path.join(path.dirname(file), 'workspace.yaml'), 8192).match(/^cwd:\s*(.+)$/m); return m ? m[1].trim().replace(/^["']|["']$/g, '') : ''; },
  },
  {
    id: 'amp', name: 'Amp', short: 'Amp',
    files() { return filesIn(path.join(XDG_DATA, 'amp', 'threads'), (n) => n.startsWith('T-') && n.endsWith('.json')); },
    read(file) {
      const m = (readJson(file)?.messages || []).slice(-1)[0]; if (!m) return { state: null };
      if (m.role !== 'assistant') return { state: 'busy' };
      const stop = m.state?.stopReason;
      if (stop === 'tool_use') return { state: 'busy' };
      if (stop === 'end_turn' || m.state?.type === 'complete') return { state: 'done', text: textOf(m.content) };
      return { state: null };
    },
  },
  {
    id: 'codebuff', name: 'Codebuff', short: 'Codebuff',
    files() {
      return ['', '-dev', '-staging'].map(s => path.join(XDG_CONFIG, `manicode${s}`, 'projects'))
        .concat(process.env.FREEBUFF_CONFIG_DIR ? [path.join(env('FREEBUFF_CONFIG_DIR'), 'projects')] : [])
        .flatMap(p => dirs(p)).flatMap(p => dirs(path.join(p, 'chats'))).map(c => path.join(c, 'chat-messages.json')).filter(f => fs.existsSync(f));
    },
    read() { return { state: null }; },
    project(file) { return path.basename(path.dirname(path.dirname(path.dirname(file)))); },
  },
  {
    id: 'opencode', name: 'OpenCode', short: 'OpenCode',
    files() { const d = path.join(XDG_DATA, 'opencode'); return filesIn(d, (n) => /^opencode.*\.db$/.test(n)).map(f => ({ file: f, stamp: [f + '-wal'] })); },
    read() { return { state: null }; },
  },
  {
    id: 'kilo', name: 'Kilo CLI', short: 'Kilo',
    files() { const f = path.join(XDG_DATA, 'kilo', 'kilo.db'); return fs.existsSync(f) ? [{ file: f, stamp: [f + '-wal'] }] : []; },
    read() { return { state: null }; },
  },
  {
    id: 'goose', name: 'Goose', short: 'Goose',
    files() {
      const roots = process.env.GOOSE_PATH_ROOT ? [path.join(env('GOOSE_PATH_ROOT'), 'data')] : [path.join(XDG_DATA, 'goose'), path.join(H, '.local', 'share', 'Block', 'goose')];
      return roots.map(r => path.join(r, 'sessions', 'sessions.db')).filter(f => fs.existsSync(f)).map(f => ({ file: f, stamp: [f + '-wal'] }));
    },
    read() { return { state: null }; },
  },
  {
    id: 'cursor', name: 'Cursor Agent', short: 'Cursor',
    files() { return dirs(path.join(H, '.cursor', 'chats')).flatMap(w => dirs(w)).map(c => path.join(c, 'store.db')).filter(f => fs.existsSync(f)).map(f => ({ file: f, stamp: [f + '-wal'] })); },
    read() { return { state: null }; },
  },
  {
    // brain/<conversation>/.system_generated/logs/transcript.jsonl: USER_INPUT (USER_EXPLICIT) is a
    // prompt, a PLANNER_RESPONSE with tool_calls is work going on, one with prose and no tool calls
    // is the answer, an empty one is a failed try (a retry follows), ERROR_MESSAGE is an error.
    // transcript_full.jsonl is a byte-identical copy and is not read.
    id: 'antigravity', name: 'Antigravity', short: 'Antigravity',
    files() {
      return AG_ROOTS().flatMap(r => dirs(path.join(r, 'brain'))).map(c => path.join(c, '.system_generated', 'logs', 'transcript.jsonl')).filter(f => fs.existsSync(f));
    },
    read(file) {
      const lines = lastLines(file);
      for (const r of lines) {
        const t = r.type;
        if (t === 'PLANNER_RESPONSE') {
          if (Array.isArray(r.tool_calls) ? r.tool_calls.length : r.tool_calls) return { state: 'busy' };
          const text = String(r.content || '').trim();
          if (text) return { state: 'done', text };
          continue;                                   // nothing in it: a failed generation, retried
        }
        if (t === 'ERROR_MESSAGE') return { state: 'done', error: true, text: String(r.content || '') };
        if (t === 'USER_INPUT') { if (r.source === 'USER_EXPLICIT') return { state: 'busy' }; continue; }
        if (AG_TOOL_RESULTS.has(t)) return { state: 'busy' };
      }
      return { state: null };
    },
    project(file) {
      const conv = path.basename(path.dirname(path.dirname(path.dirname(file))));
      const root = path.dirname(path.dirname(path.dirname(path.dirname(path.dirname(file)))));
      const cache = readJson(path.join(root, 'cache', 'last_conversations.json'), 1024 * 1024);
      if (cache && typeof cache === 'object') for (const [where, id] of Object.entries(cache)) if (id === conv && where) return path.basename(fileUrlPath(where));
      return '';
    },
  },
  {
    // Zed's agent panel: one row per thread in threads.db, the whole thread zstd-compressed and
    // rewritten on every save; messages are {"User": …} | {"Agent": {content: [{"Text": …} |
    // {"ToolUse": …} | {"Thinking": …}], tool_results}} | "Resume". A turn's message is saved with
    // its tool calls before the next request goes out, so an Agent message with a ToolUse means
    // more is coming; one with text only is the answer. updated_at moves only when a message is
    // added, so a thread re-saved for a scroll or a draft keeps its key and is not reported.
    id: 'zed', name: 'Zed', short: 'Zed',
    files() { const f = path.join(ZED_DATA, 'threads', 'threads.db'); return fs.existsSync(f) ? [{ file: f, stamp: [f + '-wal'] }] : []; },
    key(file) { const row = zedNewest(file, false); return row ? `${row.id}|${row.updated_at}` : null; },
    read(file) {
      const row = zedNewest(file, true); if (!row) return { state: null };
      const key = `${row.id}|${row.updated_at}`;
      const cwd = String(row.folder_paths || '').split('\n').find(Boolean) || '';
      const msgs = zedThread(row)?.messages;
      const last = Array.isArray(msgs) ? msgs[msgs.length - 1] : null;
      if (!last) return { state: null, key, cwd };
      const agent = typeof last === 'object' ? last.Agent : null;
      if (!agent) return { state: 'busy', key, cwd };                   // your message, a resume or a compaction
      const content = Array.isArray(agent.content) ? agent.content : [];
      if (content.some(c => c && c.ToolUse)) return { state: 'busy', key, cwd };
      const text = content.filter(c => c && typeof c.Text === 'string').map(c => c.Text).pop();
      return text != null ? { state: 'done', text, key, cwd } : { state: null, key, cwd };
    },
  },
  {
    // Xum (coder/mux): sessions/<workspace>/chat.jsonl gets one row per message once a stream has
    // finished; while one is running only partial.json changes (and is removed when it is
    // committed). A row is {id, role, parts: [text | reasoning | dynamic-tool {state}], metadata:
    // {finishReason, partial, error, …}}.
    id: 'xum', name: 'Xum (Mux)', short: 'Xum',
    files() {
      const seen = new Set(), out = [];
      for (const h of xumHomes()) {
        let real; try { real = fs.realpathSync(h); } catch { continue; }
        if (seen.has(real)) continue; seen.add(real);
        for (const d of dirs(path.join(real, 'sessions'))) { const f = path.join(d, 'chat.jsonl'); if (fs.existsSync(f)) out.push({ file: f, stamp: [path.join(d, 'partial.json')] }); }
      }
      return out;
    },
    key(file) { const r = lastLines(file, 1, 4 << 20)[0]; return r ? `${r.id}|${r.metadata?.historySequence ?? ''}` : null; },
    read(file) {
      if (fs.existsSync(path.join(path.dirname(file), 'partial.json'))) return { state: 'busy' };   // a stream is still going
      const r = lastLines(file, 1, 4 << 20)[0]; if (!r) return { state: null };   // a row holds the tools' output too
      const key = `${r.id}|${r.metadata?.historySequence ?? ''}`, m = r.metadata || {};
      if (r.role !== 'assistant') return { state: 'busy', key };
      if (m.partial) return { state: 'skip', key };                         // interrupted: you stopped it
      if (m.error) return { state: 'done', error: true, key };
      const parts = Array.isArray(r.parts) ? r.parts : [];
      if (m.finishReason === 'tool-calls' || parts.some(p => p && p.type === 'dynamic-tool' && p.state === 'input-available')) return { state: 'busy', key };
      const text = parts.filter(p => p && p.type === 'text' && p.text).map(p => p.text).pop() || '';
      return { state: 'done', text, key };
    },
  },
  {
    // Kode (shareAI-lab/Kode-cli): Claude Code style logs in <root>/projects/<cwd>/<session>.jsonl
    // (sub-agents write <session>/subagents/…, not followed). An assistant line holds the
    // Anthropic message; one with a tool_use block means a tool runs next.
    id: 'kode', name: 'Kode', short: 'Kode',
    files() {
      const v = process.env.KODE_CONFIG_DIR ?? process.env.ANYKODE_CONFIG_DIR;
      const root = v != null && v.trim() ? path.resolve(v.trim().replace(/^~(?=$|[\\/])/, H)) : path.join(H, '.kode');
      return dirs(path.join(root, 'projects')).flatMap(p => filesIn(p, ext('.jsonl')));
    },
    key(file) { const r = lastLines(file).find(x => x && x.uuid && !x.isSidechain); return r ? r.uuid : null; },
    read(file) {
      for (const r of lastLines(file)) {
        if (r.isSidechain || (r.type !== 'assistant' && r.type !== 'user')) continue;
        const c = r.message?.content, blocks = Array.isArray(c) ? c : [];
        const said = typeof c === 'string' ? c : blocks.filter(b => b && b.type === 'text').map(b => b.text).join('\n');
        if (KODE_STOPPED.test(said.trim())) return { state: 'skip', key: r.uuid, cwd: r.cwd };
        if (r.type === 'user') return { state: 'busy', key: r.uuid, cwd: r.cwd };
        if (r.isApiErrorMessage) return { state: 'done', error: true, key: r.uuid, cwd: r.cwd };
        if (blocks.some(b => b && b.type === 'tool_use') || r.message?.stop_reason === 'tool_use') return { state: 'busy', key: r.uuid, cwd: r.cwd };
        return { state: 'done', text: said, key: r.uuid, cwd: r.cwd };
      }
      return { state: null };
    },
  },
  ...[['cline', 'Cline', 'saoudrizwan.claude-dev'], ['roo', 'Roo Code', 'rooveterinaryinc.roo-cline'], ['kilocode', 'Kilo Code', 'kilocode.kilo-code']].map(([id, name, extId]) => ({
    id, name, short: name.split(' ')[0],
    files() {
      return EDITORS.map(e => path.join(EDITOR_HOME, e, 'User', 'globalStorage', extId, 'tasks')).flatMap(t => dirs(t))
        .map(t => path.join(t, 'ui_messages.json')).filter(f => fs.existsSync(f));
    },
    read(file) {
      const list = readJson(file); if (!Array.isArray(list)) return { state: null };
      for (let i = list.length - 1; i >= 0; i--) {
        const m = list[i]; if (!m) continue;
        if (m.partial) return { state: 'busy' };
        if (m.type === 'ask') {
          if (m.ask === 'completion_result') { const said = list.slice(0, i).reverse().find(x => x.type === 'say' && x.say === 'completion_result'); return { state: 'done', text: said?.text || m.text || '' }; }
          if (['resume_task', 'resume_completed_task', 'new_task'].includes(m.ask)) return { state: null };
          return { state: 'waiting', ask: m.ask };          // followup, command, tool, api_req_failed, …
        }
        if (m.type === 'say') { if (m.say === 'completion_result') return { state: 'done', text: m.text || '' }; return { state: 'busy' }; }
      }
      return { state: null };
    },
  })),
];
const BY_ID = Object.fromEntries(AGENTS.map(a => [a.id, a]));

// ---- the watcher --------------------------------------------------------------------------------
class OtherAgentWatch {
  constructor({ emit }) {
    this.emit = emit;
    this.tracked = new Map();   // file -> { agent, stamp, extra, burst: {since, last, checkAt} | null }
    this.found = new Set();     // agents with any session files
    this.cfg = {};
    this.lastDone = null;
  }
  start(cfg) {
    this.cfg = cfg || {};
    if (this.pollTimer) return;
    this.discover(true);
    this.discoverTimer = setInterval(() => this.discover(false), 60_000);
    this.pollTimer = setInterval(() => this.poll(), POLL_MS);
  }
  configure(cfg) { this.cfg = cfg || {}; }
  stop() { clearInterval(this.discoverTimer); clearInterval(this.pollTimer); this.discoverTimer = this.pollTimer = null; this.tracked.clear(); }
  status() { return { found: [...this.found].map(id => BY_ID[id].name), following: this.tracked.size, lastDone: this.lastDone }; }

  stampOf(file, extra) {
    let m = 0, s = 0;
    for (const f of [file, ...(extra || [])]) { try { const st = fs.statSync(f); m = Math.max(m, st.mtimeMs); s += st.size; } catch {} }
    return `${m}:${s}`;
  }

  /** List each agent's session files; follow the recently touched ones. */
  discover(initial) {
    const now = Date.now(), seen = new Set();
    for (const a of AGENTS) {
      let list = [];
      try { list = a.files(); } catch {}
      if (list.length) this.found.add(a.id);
      for (const item of list) {
        const file = typeof item === 'string' ? item : item.file, extra = item.stamp || [];
        let st; try { st = fs.statSync(file); } catch { continue; }
        if (now - st.mtimeMs > RECENT_MS) continue;
        seen.add(file);
        if (this.tracked.has(file)) continue;
        const t = { agent: a.id, extra, stamp: this.stampOf(file, extra), burst: null };
        if (a.key) try { t.key = a.key(file); } catch {}               // what was there before: not news
        // a session that began since the last listing: its work started when the file was made
        if (!initial && now - st.birthtimeMs < 5 * 60_000 && st.birthtimeMs > 0) t.burst = { since: st.birthtimeMs, last: st.mtimeMs };
        this.tracked.set(file, t);
      }
    }
    for (const f of this.tracked.keys()) if (!seen.has(f) && !this.tracked.get(f).burst) this.tracked.delete(f);
  }

  poll() {
    const now = Date.now();
    for (const [file, t] of this.tracked) {
      if (this.cfg[t.agent] === false) continue;
      const stamp = this.stampOf(file, t.extra);
      if (stamp !== t.stamp) {
        t.stamp = stamp;
        if (!t.burst) t.burst = { since: now - POLL_MS / 2, last: now };
        else t.burst.last = now;
        continue;
      }
      const b = t.burst; if (!b) continue;
      const quiet = now - b.last;
      if (quiet < QUIET_EXACT) continue;
      const a = BY_ID[t.agent];
      // read the last record once per change of the file, not on every poll
      if (t.readStamp !== t.stamp) { t.readStamp = t.stamp; try { t.read = a.read(file) || { state: null }; } catch { t.read = { state: null }; } }
      const r = t.read;
      if (r.state === 'busy' && quiet < QUIET_BUSY) continue;
      if (r.state == null && quiet < QUIET_GUESS) continue;
      t.burst = null;
      if (r.state === 'skip') { if (r.key != null) t.key = r.key; continue; }
      if (r.key != null) { if (r.key === t.key) continue; t.key = r.key; }   // nothing new was said
      this.report(a, file, r.state === 'busy' ? { ...r, state: null } : r, b);
    }
  }

  report(a, file, r, b) {
    const durationMs = Math.max(0, b.last - b.since);
    if (durationMs < (Number(this.cfg.minSeconds) || 0) * 1000) return;   // you were probably watching
    let cwd = r.cwd || ''; if (!cwd && a.cwd) try { cwd = a.cwd(file) || ''; } catch {}
    const project = cwd ? path.basename(cwd) : (a.project ? a.project(file) : '');
    const state = r.state === 'waiting' ? 'waiting' : r.state === 'done' ? (r.error ? 'error' : 'done') : 'stopped';
    this.lastDone = { agent: a.id, name: a.name, project, at: Date.now() };
    this.emit({ kind: 'agent-done', level: 'done', agent: a.id, name: a.name, short: a.short, state, project, title: '', durationMs, text: r.text ? firstSentence(r.text) : '' });
  }
}

module.exports = { OtherAgentWatch, AGENTS };
