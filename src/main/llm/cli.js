// The user's AI subscriptions as Pofuduk's brain, through the official command-line tools they
// already use and are signed in to: Claude Code (Claude Pro/Max), Codex (ChatGPT plans) and
// Gemini CLI (a Google account, Google AI Pro/Ultra).
//
// Each step runs the tool once, headless, with every tool of its own switched off: it only
// writes text. Pofuduk's tools are described in the prompt and called with <tool_call> blocks,
// so each call still goes through Pofuduk's own checks and approvals. The tools' sign-in stays
// theirs: no login data of either is read here.
//
// Fail closed: if a tool reports any tool or MCP server of its own as available, or starts to
// use one, the step is stopped.
const { spawn, execFile } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const IS_WIN = process.platform === 'win32';
const HOME = os.homedir();
const RESULT_MAX = 12000;          // a tool result in the re-sent history, in characters
const STEP_TIMEOUT = 15 * 60_000;

const userFacing = (msg, extra = {}) => Object.assign(new Error(msg), { userFacing: true }, extra);

// ---- finding the programs -------------------------------------------------------------------
// Started from the desktop, Pofuduk does not get the PATH of a terminal: tools installed with
// npm under a Node version manager (fnm, nvm, volta, asdf, mise) are not on it. Look there too.
function versionDirs(root, sub) {
  let names = []; try { names = fs.readdirSync(root); } catch { return []; }
  const v = (n) => n.replace(/^v/, '').split('.').map(x => parseInt(x, 10) || 0);
  names.sort((a, b) => { const x = v(a), y = v(b); for (let i = 0; i < 3; i++) if ((y[i] || 0) !== (x[i] || 0)) return (y[i] || 0) - (x[i] || 0); return 0; });
  return names.map(n => path.join(root, n, sub));
}
function searchDirs() {
  // fnm's per-terminal folders vanish with the terminal; its version folders are searched below
  const env = process.env, dirs = (env.PATH || '').split(path.delimiter).filter(d => !/fnm_multishells/.test(d));
  if (IS_WIN) {
    const ad = env.APPDATA || path.join(HOME, 'AppData', 'Roaming'), la = env.LOCALAPPDATA || path.join(HOME, 'AppData', 'Local');
    dirs.push(path.join(ad, 'npm'), path.join(HOME, '.local', 'bin'), path.join(HOME, '.bun', 'bin'), path.join(la, 'Volta', 'bin'), path.join(HOME, 'scoop', 'shims'),
      ...versionDirs(path.join(ad, 'fnm', 'node-versions'), 'installation'), ...versionDirs(path.join(ad, 'nvm'), ''));
  } else {
    const xdg = env.XDG_DATA_HOME || path.join(HOME, '.local', 'share');
    dirs.push(path.join(HOME, '.local', 'bin'), path.join(HOME, '.claude', 'local'), path.join(HOME, 'bin'), path.join(HOME, '.npm-global', 'bin'),
      path.join(HOME, '.volta', 'bin'), path.join(HOME, '.bun', 'bin'), path.join(HOME, '.yarn', 'bin'), path.join(xdg, 'pnpm'), path.join(HOME, 'Library', 'pnpm'),
      '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/snap/bin');
    for (const root of [path.join(xdg, 'fnm', 'node-versions'), path.join(HOME, '.fnm', 'node-versions'), path.join(HOME, 'Library', 'Application Support', 'fnm', 'node-versions')]) {
      dirs.push(...versionDirs(root, path.join('installation', 'bin')));
    }
    dirs.push(...versionDirs(path.join(HOME, '.nvm', 'versions', 'node'), 'bin'), ...versionDirs(path.join(HOME, '.asdf', 'installs', 'nodejs'), 'bin'),
      ...versionDirs(path.join(xdg, 'mise', 'installs', 'node'), 'bin'));
  }
  return [...new Set(dirs.filter(Boolean))];
}
const isFile = (f) => { try { return fs.statSync(f).isFile(); } catch { return false; } };
function findCommand(name) {
  const names = IS_WIN ? [`${name}.exe`, `${name}.cmd`, name] : [name];
  for (const d of searchDirs()) for (const n of names) {
    const f = path.join(d, n);
    if (isFile(f)) { try { fs.accessSync(f, IS_WIN ? fs.constants.R_OK : fs.constants.X_OK); return f; } catch {} }
  }
  return null;
}
function isNodeScript(f) {
  if (/\.(c|m)?js$/i.test(f)) return true;
  try { const fd = fs.openSync(f, 'r'); const b = Buffer.alloc(128); fs.readSync(fd, b, 0, 128, 0); fs.closeSync(fd); return /^#!.*\bnode\b/.test(b.toString('utf8').split('\n')[0]); } catch { return false; }
}
/** How to start a found command: a program, or a node script plus the node to run it with
 *  (the one installed next to it, any other, or Pofuduk's own Electron acting as node). */
function launcher(found, prof) {
  const binDir = path.dirname(found);
  let real = found; try { real = fs.realpathSync(found); } catch {}
  if (IS_WIN && !/\.exe$/i.test(real)) {      // an npm .cmd shim: run what it points at
    real = prof.npmEntries.map(e => path.join(binDir, 'node_modules', e)).find(isFile) || real;
  }
  if (IS_WIN && /\.(cmd|bat|ps1)$/i.test(real)) return null;
  if (!isNodeScript(real)) return { file: real, binDir };
  const local = path.join(binDir, IS_WIN ? 'node.exe' : 'node');
  return { script: real, node: isFile(local) ? local : findCommand('node'), binDir };
}

// ---- the two tools --------------------------------------------------------------------------
const CODEX_OFF = ['shell_tool', 'unified_exec', 'code_mode_host', 'view_image', 'image_generation', 'apps', 'browser_use', 'browser_use_external',
  'computer_use', 'in_app_browser', 'plugins', 'hooks', 'multi_agent', 'multi_agent_v2', 'collaboration_modes', 'goals', 'sleep_tool', 'tool_suggest',
  'shell_snapshot', 'memories', 'workspace_dependencies', 'skill_mcp_dependency_install', 'realtime_conversation', 'in_app_chat', 'in_app_local_automation'];
const CODEX_MUST = ['shell_tool', 'unified_exec', 'code_mode_host'];   // without these off, Codex could read files on its own

const PROFILES = {
  'claude-code': {
    name: 'Claude Code', command: 'claude',
    npmEntries: ['@anthropic-ai/claude-code/bin/claude.exe', '@anthropic-ai/claude-code/cli.js'],
    install: IS_WIN ? 'irm https://claude.ai/install.ps1 | iex' : 'curl -fsSL https://claude.ai/install.sh | bash', login: 'terminalde `claude` çalıştırıp giriş yap',
    setup: 'claude-code',   // the chat and settings offer a button that installs it and signs in (claude-setup.js)
    // with this set, Claude Code bills the key instead of using the subscription sign-in
    dropEnv: ['ANTHROPIC_API_KEY'],
    probe: [['--help']],
    check([help]) {
      const need = ['--print', '--output-format', '--tools', '--setting-sources', '--strict-mcp-config', '--system-prompt'];
      const missing = need.filter(f => !help.includes(f));
      if (missing.length) throw userFacing(`Bu Claude Code sürümü çok eski (${missing.join(', ')} yok). Güncellemek için terminalde: claude update`);
      // --system-prompt-file is not listed on its own, only as "--system-prompt[-file]"
      return { has: (f) => help.includes(f), sysFile: /system-prompt(-file|\[-file\])/.test(help) };
    },
    args({ model, effort, sys, sysFile, caps }) {
      // --tools "": none of its own tools; --setting-sources "": none of the user's settings,
      // hooks or plugins; --strict-mcp-config without --mcp-config: no MCP servers
      const a = ['-p', '--output-format', 'stream-json', '--verbose', '--tools', '', '--setting-sources', '', '--strict-mcp-config',
        ...(caps.sysFile ? ['--system-prompt-file', sysFile] : ['--system-prompt', sys])];
      for (const f of ['--include-partial-messages', '--no-session-persistence', '--disable-slash-commands']) if (caps.has(f)) a.push(f);
      if (model) a.push('--model', model);
      if (effort && effort !== 'auto' && caps.has('--effort')) a.push('--effort', effort);
      return a;
    },
    stdin: ({ conversation }) => conversation,
    parser: claudeParser,
    loginError: /not logged in|please run \/login|invalid api key|oauth|authenticat|401/i,
    async models() {
      return ['sonnet', 'opus', 'haiku', 'fable', 'claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-5-5', 'claude-fable-5-2'];
    },
  },
  codex: {
    name: 'Codex', command: 'codex',
    npmEntries: ['@openai/codex/bin/codex.js'],
    install: 'npm i -g @openai/codex', login: 'terminalde `codex login` çalıştır',
    probe: [['exec', '--help'], ['features', 'list']],
    check([help, features]) {
      const known = new Set(features.split('\n').map(l => l.trim().split(/\s+/)[0]).filter(Boolean));
      const missing = CODEX_MUST.filter(f => !known.has(f));
      if (missing.length || !help.includes('--json') || !help.includes('--sandbox')) {
        throw userFacing(`Bu Codex sürümünde kendi araçları güvenle kapatılamıyor (${missing.join(', ') || '--json/--sandbox'} yok); Pofuduk onu beyin olarak kullanmıyor. Codex’i güncellemeyi dene: npm i -g @openai/codex`);
      }
      return { has: (f) => help.includes(f), off: CODEX_OFF.filter(f => known.has(f)) };
    },
    args({ model, effort, cwd, caps }) {
      const a = ['exec', '--json', '--skip-git-repo-check', '-s', 'read-only', '-C', cwd, '-c', 'approval_policy="never"', '-c', 'web_search="disabled"'];
      for (const f of ['--ephemeral', '--ignore-user-config', '--ignore-rules']) if (caps.has(f)) a.push(f);
      for (const f of caps.off) a.push('--disable', f);
      if (model) a.push('-m', model);
      if (effort && effort !== 'auto') a.push('-c', `model_reasoning_effort="${effort}"`);
      a.push('-');
      return a;
    },
    // Codex has no system prompt option: everything goes in the prompt
    stdin: ({ system, conversation }) => `${system}\n\n${conversation}`,
    parser: codexParser,
    loginError: /not logged in|codex login|unauthori[sz]ed|401|sign in/i,
    async models() {
      // only the model list; the file has other keys that are not read
      const file = path.join(process.env.CODEX_HOME || path.join(HOME, '.codex'), 'models_cache.json');
      let list = []; try { list = JSON.parse(fs.readFileSync(file, 'utf8')).models || []; } catch {}
      return list.filter(m => m && m.slug && m.visibility !== 'hide').sort((a, b) => (a.priority ?? 99) - (b.priority ?? 99)).map(m => m.slug);
    },
    // nothing chosen: the newest of its fast, cheap models, if it lists one
    async defaultModel() { return (await this.models()).find(m => /luna|mini|nano|lite/i.test(m)) || ''; },
  },
  gemini: {
    name: 'Gemini CLI', command: 'gemini',
    npmEntries: ['@google/gemini-cli/bundle/gemini.js', '@google/gemini-cli/dist/index.js'],
    install: 'npm i -g @google/gemini-cli', login: 'terminalde `gemini` çalıştırıp Google hesabınla giriş yap',
    probe: [['--help']],
    check([help]) {
      const need = ['--output-format', 'stream-json', '--admin-policy', '--extensions', '--allowed-mcp-server-names'];
      const missing = need.filter(f => !help.includes(f));
      if (missing.length) throw userFacing(`Bu Gemini CLI sürümünde kendi araçları güvenle kapatılamıyor (${missing.join(', ')} yok); Pofuduk onu beyin olarak kullanmıyor. Güncellemek için: npm i -g @google/gemini-cli`);
      return { has: (f) => help.includes(f) };
    },
    // Its own tools, MCP servers, extensions, hooks, skills, sub-agents and GEMINI.md files off:
    // an admin policy that denies every tool (a denied tool is not even shown to the model) and
    // settings for Pofuduk's own work folder, trusted for this run only. The system settings of
    // an administrator are left alone; they still apply.
    prepare(cwd) {
      const dir = path.join(cwd, '.gemini');
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({
        hooksConfig: { enabled: false }, skills: { enabled: false }, mcp: { allowed: [] }, tools: { core: [] },
        experimental: { enableAgents: false, autoMemory: false }, context: { fileName: 'POFUDUK-NO-CONTEXT.md' },
        general: { enableAutoUpdate: false, enableAutoUpdateNotification: false, checkpointing: { enabled: false } },
      }, null, 2), { mode: 0o600 });
      const policy = path.join(cwd, 'gemini-deny-all.toml');
      fs.writeFileSync(policy, '[[rule]]\ntoolName = "*"\ndecision = "deny"\npriority = 999\n', { mode: 0o600 });
      return { policy };
    },
    env: ({ sysFile }) => ({ GEMINI_SYSTEM_MD: sysFile }),   // Pofuduk's prompt in place of its own
    args({ model, prep, caps }) {
      const a = ['-o', 'stream-json', '--admin-policy', prep.policy, '-e', 'none', '--allowed-mcp-server-names', 'pofuduk-none', '--approval-mode', 'default'];
      if (caps.has('--skip-trust')) a.push('--skip-trust');
      if (model) a.push('-m', model);
      a.push('-p', 'Yukarıdaki konuşmanın sıradaki asistan mesajını yaz.');
      return a;
    },
    stdin: ({ conversation }) => conversation,
    parser: geminiParser,
    loginError: /auth method|GEMINI_API_KEY|log ?in|authenticat|credential|oauth|401|403/i,
    async models() { return ['flash-lite', 'flash', 'pro', 'auto']; },
  },
};
const profileOf = (provider) => {
  const p = PROFILES[provider.type];
  if (!p) throw userFacing(`Bilinmeyen sağlayıcı türü: ${provider.type}`);
  return p;
};

function locate(provider) {
  const prof = profileOf(provider);
  const custom = (provider.binPath || '').trim();
  const found = custom ? (isFile(custom) ? custom : null) : findCommand(prof.command);
  if (!found) {
    throw userFacing(custom ? `${prof.name} bu yolda bulunamadı: ${custom}` : `${prof.name} bu bilgisayarda bulunamadı. Kurmak için: ${prof.install}. Kuruluysa sağlayıcı kartında programın yolunu belirt.`, { notFound: true, setup: custom ? undefined : prof.setup });
  }
  const l = launcher(found, prof);
  if (!l) throw userFacing(`${prof.name} bulundu ama çalıştırılacak dosyası bulunamadı (${found}).`);
  return { ...l, found, dropEnv: prof.dropEnv || [] };
}

function execText(l, args, timeout = 20000) {
  const [file, argv, env] = l.script ? [l.node || process.execPath, [l.script, ...args], l.node ? {} : { ELECTRON_RUN_AS_NODE: '1' }] : [l.file, args, {}];
  return new Promise((resolve) => {
    execFile(file, argv, { timeout, maxBuffer: 4 * 1024 * 1024, windowsHide: true, env: childEnv(l, env, l.dropEnv) }, (err, stdout, stderr) => resolve({ ok: !err, out: `${stdout || ''}`, err: `${stderr || err?.message || ''}` }));
  });
}
function childEnv(l, extra = {}, drop = []) {
  const env = { ...process.env, ...extra };
  for (const k of drop) delete env[k];
  env.PATH = [l.binDir, l.node && path.dirname(l.node), process.env.PATH].filter(Boolean).join(path.delimiter);
  // started from inside a Claude Code session (a terminal), Claude Code would see itself nested
  for (const k of ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SSE_PORT']) delete env[k];
  return env;
}

// what each found program can do, checked once per program file version
const caps = new Map();
async function capabilities(prof, l) {
  let mtime = 0; try { mtime = fs.statSync(l.script || l.file).mtimeMs; } catch {}
  const key = `${l.script || l.file}:${mtime}`;
  if (!caps.has(key)) {
    caps.set(key, (async () => {
      const outs = [];
      for (const args of prof.probe) { const r = await execText(l, args); outs.push(r.out + r.err); }
      return prof.check(outs);
    })());
  }
  try { return await caps.get(key); } catch (e) { caps.delete(key); throw e; }
}

// ---- the prompt -----------------------------------------------------------------------------
const TAGS = /<(\/?)(tool_call|tool_result|user|assistant|conversation)\b/gi;
const esc = (s) => String(s ?? '').replace(TAGS, '‹$1$2');

function protocol(tools) {
  const list = tools.map(t => `## ${t.name}\n${t.description}\nGirdi şeması: ${JSON.stringify(t.schema)}`).join('\n\n');
  return [
    '# Araç kullanımı',
    'Bu oturumda kendi yerleşik araçların (kabuk, dosya, web, alt ajan, eklenti ve benzerleri) KAPALI; onları çağırmaya çalışma. Bilgisayarda iş yapmak için yalnızca aşağıdaki Pofuduk araçlarını kullan.',
    'Bir araç çağırmak için cevabının EN SONUNA her çağrı için ayrı bir blok yaz:',
    '<tool_call>',
    '{"name": "araç_adı", "input": {"alan": "değer"}}',
    '</tool_call>',
    'Kurallar:',
    '- input, aracın şemasına uyan bir JSON nesnesi olsun; blokların içine başka bir şey yazma.',
    '- Bloklardan sonra hiçbir şey yazma ve sonucu kendin uydurma. Araçları Pofuduk çalıştırır (gerekirse kullanıcıya onaylatır); sonuçları bir sonraki mesajda <tool_result> olarak gelir.',
    '- Araç gerekmiyorsa blok yazma, sadece cevabını yaz.',
    '- Konuşma geçmişi <user>, <assistant> ve <tool_result> etiketleriyle verilir. Sen yalnızca sıradaki asistan mesajını yaz; <assistant> gibi etiketler koyma.',
    '',
    'Araçlar:',
    list || '(bu oturumda araç yok)',
  ].join('\n');
}

function conversation(history) {
  const out = [];
  for (const m of history) {
    if (m.role === 'user') out.push(`<user>\n${esc(m.text)}\n</user>`);
    else if (m.role === 'assistant') {
      const calls = (m.toolCalls || []).map(tc => `<tool_call>\n${JSON.stringify({ name: tc.name, input: tc.input || {} })}\n</tool_call>`);
      out.push(`<assistant>\n${[esc(m.text || '').trim(), ...calls].filter(Boolean).join('\n')}\n</assistant>`);
    } else if (m.role === 'tool') {
      let c = String(m.content ?? '');
      if (c.length > RESULT_MAX) c = `${c.slice(0, RESULT_MAX)}\n… (${c.length - RESULT_MAX} karakter kısaltıldı)`;
      out.push(`<tool_result name="${m.name}"${m.isError ? ' error="true"' : ''}>\n${esc(c)}\n</tool_result>`);
    }
  }
  return `<conversation>\n${out.join('\n\n')}\n</conversation>\n\nSıradaki asistan mesajını yaz.`;
}

// ---- reading the answer ---------------------------------------------------------------------
const OPEN = '<tool_call>';
/** Text shown while it streams: everything before the first tool call, never half a tag. */
function visibleLength(text) {
  const i = text.indexOf('<tool_call');
  if (i >= 0) return i;
  for (let k = Math.min(OPEN.length - 1, text.length); k > 0; k--) if (OPEN.startsWith(text.slice(-k))) return text.length - k;
  return text.length;
}
function streamer(onText) {
  let full = '', shown = 0;
  return {
    push(d) { full += d; const n = visibleLength(full); if (n > shown) { onText?.(full.slice(shown, n)); shown = n; } },
    reset(sep = '') { if (shown && sep) onText?.(sep); full = ''; shown = 0; },
  };
}
/** Tool calls in an answer: {text without them, calls}. A call that is not valid JSON is kept
 *  with inputError, so the agent tells the model to try again. */
function parseAnswer(raw) {
  const calls = [];
  const take = (body) => {
    const src = body.trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
    const id = `cli_${crypto.randomUUID()}`;
    try {
      const j = JSON.parse(src);
      const name = j.name || j.tool || j.function || '';
      let input = j.input ?? j.arguments ?? j.parameters ?? {};
      if (typeof input === 'string') input = JSON.parse(input);
      calls.push({ id, name: String(name), input: input && typeof input === 'object' ? input : {} });
    } catch (e) {
      calls.push({ id, name: (src.match(/"name"\s*:\s*"([^"]+)"/) || [])[1] || 'unknown', input: {}, inputError: e.message });
    }
    return '';
  };
  let text = raw.replace(/<tool_call>([\s\S]*?)<\/tool_call>/g, (_, b) => take(b));
  const open = text.indexOf(OPEN);   // cut off before the closing tag
  if (open >= 0) { take(text.slice(open + OPEN.length)); text = text.slice(0, open); }
  return { text: text.trim(), calls };
}

function claudeParser({ onText, abort }) {
  const s = streamer(onText);
  let final = null, msgText = '', error = '', usage = null, partial = false, init = false;
  const NOT_EMPTY = 'Claude Code kendi araçları kapalı olarak açılmadı; güvenlik için durduruldu.';
  return {
    line(d) {
      if (d.type === 'system' && d.subtype === 'init') {
        // it must say, before anything else, that it has no tools and no MCP servers
        const none = (v) => Array.isArray(v) && v.length === 0;
        if (!none(d.tools) || !(d.mcp_servers === undefined || none(d.mcp_servers))) { abort(NOT_EMPTY); return; }
        init = true;
      } else if (!init && ['stream_event', 'assistant', 'result'].includes(d.type)) {
        abort(NOT_EMPTY);
      } else if (d.type === 'stream_event') {
        const e = d.event || {};
        if (e.type === 'message_start' && msgText) s.reset('\n\n');
        if (e.type === 'content_block_delta' && e.delta?.type === 'text_delta') { partial = true; s.push(e.delta.text); }
        if (e.type === 'content_block_start' && e.content_block?.type === 'tool_use') abort('Claude Code kendi aracını kullanmaya çalıştı; güvenlik için durduruldu.');
      } else if (d.type === 'assistant') {
        for (const b of d.message?.content || []) {
          if (b.type === 'tool_use') abort('Claude Code kendi aracını kullanmaya çalıştı; güvenlik için durduruldu.');
          if (b.type === 'text') { msgText += b.text; if (!partial) s.push(b.text); }
        }
      } else if (d.type === 'result') {
        usage = d.usage || null;
        if (d.is_error || (d.subtype && d.subtype !== 'success')) error = (typeof d.result === 'string' && d.result) || (d.errors || []).join('; ') || d.subtype || 'hata';
        else final = typeof d.result === 'string' ? d.result : msgText;
      }
    },
    done() { return { raw: final, error, usage }; },
  };
}

function codexParser({ onText, abort }) {
  const s = streamer(onText);
  const SAFE = new Set(['agent_message', 'reasoning', 'error', 'todo_list']);
  const messages = []; let error = '', usage = null, completed = false;
  return {
    line(d) {
      if (d.type?.startsWith('item.')) {
        const it = d.item || {};
        if (!SAFE.has(it.type)) { abort(`Codex kendi aracını (${it.type}) kullanmaya çalıştı; güvenlik için durduruldu.`); return; }
        if (d.type === 'item.completed' && it.type === 'agent_message' && it.text) { s.reset('\n\n'); s.push(it.text); messages.push(it.text); }
      } else if (d.type === 'turn.completed') { usage = d.usage || null; completed = true; }
      else if (d.type === 'turn.failed') error = d.error?.message || 'Codex turu başarısız oldu';
      else if (d.type === 'error') error = d.message || error;
    },
    done() {
      if (completed) error = '';
      // tool calls from every message; the shown text is the last thing it said
      return { raw: completed ? messages.join('\n\n') : null, error, usage, lastText: [...messages].reverse().map(m => parseAnswer(m).text).find(Boolean) || '' };
    },
  };
}

function geminiParser({ onText, abort }) {
  const s = streamer(onText);
  let text = '', error = '', usage = null, finished = false, init = false;
  return {
    line(d) {
      if (d.type === 'init') init = true;
      else if (d.type === 'tool_use' || d.type === 'tool_result') abort(`Gemini CLI kendi aracını (${d.tool_name || 'araç'}) kullanmaya çalıştı; güvenlik için durduruldu.`);
      else if (d.type === 'message' && d.role === 'assistant') {     // role "user" is our prompt echoed back
        if (!init) { abort('Gemini CLI beklenen biçimde açılmadı; güvenlik için durduruldu.'); return; }
        const c = typeof d.content === 'string' ? d.content : '';
        if (d.delta === false) { s.reset(); text = c; s.push(c); } else { text += c; s.push(c); }
      } else if (d.type === 'result') {
        finished = true; usage = d.stats || null;
        if (d.status !== 'success') error = d.error?.message || 'Gemini CLI hata verdi';
      }
    },
    done() { return { raw: finished && !error ? text : null, error, usage }; },
  };
}

// ---- one step -------------------------------------------------------------------------------
function workDir() {
  const d = path.join(os.tmpdir(), `pofuduk-brain-${os.userInfo().username || 'user'}`);
  fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  return d;
}

async function runTurn({ provider, system, tools, history, signal, onText }) {
  const prof = profileOf(provider);
  const l = locate(provider);
  const caps = await capabilities(prof, l);
  const cwd = workDir();
  const sys = `${system}\n\n${protocol(tools)}`;
  const sysFile = path.join(cwd, `system-${crypto.randomUUID()}.txt`);
  fs.writeFileSync(sysFile, sys, { mode: 0o600 });
  const prep = prof.prepare?.(cwd) || {};
  const model = (provider.model || '').trim() || (await prof.defaultModel?.()) || '';
  const args = prof.args({ model, effort: provider.effort, sys, sysFile, cwd, caps, prep });
  const input = prof.stdin({ system: sys, conversation: conversation(history) });

  let stopped = '';
  const result = await new Promise((resolve, reject) => {
    const [file, argv, runner] = l.script ? [l.node || process.execPath, [l.script, ...args], l.node ? {} : { ELECTRON_RUN_AS_NODE: '1' }] : [l.file, args, {}];
    const extra = { ...runner, ...(prof.env?.({ sysFile }) || {}) };
    let child;
    try { child = spawn(file, argv, { cwd, env: childEnv(l, extra, l.dropEnv), stdio: ['pipe', 'pipe', 'pipe'], detached: !IS_WIN, windowsHide: true }); }
    catch (e) { reject(userFacing(`${prof.name} başlatılamadı: ${e.message}`)); return; }
    // the whole process group: Codex's script starts the real program as a child
    const kill = () => {
      try { if (IS_WIN) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }); else process.kill(-child.pid, 'SIGTERM'); }
      catch { try { child.kill('SIGTERM'); } catch {} }
    };
    const abort = (why) => { if (!stopped) { stopped = why; kill(); } };
    const parser = prof.parser({ onText: (t) => { if (!stopped) onText?.(t); }, abort });
    let buf = '', stderr = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d) => {
      buf += d; let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line || stopped) continue;
        let o; try { o = JSON.parse(line); } catch { continue; }
        parser.line(o);
      }
    });
    child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-8000); });
    const timer = setTimeout(() => abort('Model 15 dakikada cevap vermedi; durduruldu.'), STEP_TIMEOUT);
    const onAbort = () => abort('aborted');
    signal?.addEventListener('abort', onAbort, { once: true });
    child.on('error', (e) => { clearTimeout(timer); reject(userFacing(`${prof.name} başlatılamadı: ${e.message}`)); });
    child.on('close', (code) => {
      clearTimeout(timer); signal?.removeEventListener('abort', onAbort);
      if (buf.trim() && !stopped) { try { parser.line(JSON.parse(buf.trim())); } catch {} }
      resolve({ code, stderr, ...parser.done() });
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  }).finally(() => { try { fs.unlinkSync(sysFile); } catch {} });

  if (signal?.aborted || stopped === 'aborted') throw Object.assign(new Error('aborted'), { aborted: true });
  if (stopped) throw userFacing(stopped);
  if (result.error || result.raw == null) {
    const detail = result.error || result.stderr.trim().split('\n').filter(Boolean).slice(-2).join(' ') || `yarıda kesildi (çıkış kodu ${result.code})`;
    if (prof.loginError.test(detail)) throw userFacing(`${prof.name} oturumu açık değil: ${prof.login}. (${detail.slice(0, 160)})`, { setup: prof.setup });
    throw userFacing(`${prof.name}: ${detail.slice(0, 400)}`);
  }
  const { text, calls } = parseAnswer(result.raw);
  return {
    text: result.lastText ?? text, toolCalls: calls, stop: calls.length ? 'tool_use' : 'end',
    raw: null, usage: result.usage,
  };
}

async function listModels(provider) {
  const prof = profileOf(provider);
  locate(provider);                         // say so when the program is not there
  const models = await prof.models();
  if (!models.length) throw userFacing(`${prof.name} model listesi bulunamadı; model adını elle yaz ya da boş bırak (varsayılanı kullanılır).`);
  return models;
}

/** For the settings page: is the program there, which version. */
async function status(provider) {
  const prof = profileOf(provider);
  let l; try { l = locate(provider); } catch (e) { return { found: false, error: e.message, install: prof.install }; }
  const v = await execText(l, ['--version'], 8000);
  const version = (v.out.match(/\d+\.\d+\.\d+/) || [])[0] || '';
  let ready = true, error = '';
  try { await capabilities(prof, l); } catch (e) { ready = false; error = e.message; }
  const defaultModel = (await prof.defaultModel?.().catch(() => '')) || '';
  return { found: true, path: l.found, version, ready, error, defaultModel };
}

/** Which of the tools are installed, without starting them (first start picks one). */
function installed() {
  const out = {};
  for (const [type, prof] of Object.entries(PROFILES)) out[type] = !!findCommand(prof.command);
  return out;
}

const TYPES = Object.keys(PROFILES);
/** The `claude` program the setup button would start (the card's own path first), or null. */
function claudeProgram(provider) {
  const custom = (provider?.binPath || '').trim();
  return custom ? (isFile(custom) ? custom : null) : findCommand('claude');
}

module.exports = { runTurn, listModels, status, installed, claudeProgram, TYPES, parseAnswer, conversation, visibleLength };
