// Speech in/out. STT: any OpenAI-compatible /audio/transcriptions endpoint; "auto" finds a
// running whisper.cpp server (e.g. the dikte app's) by reading its command line (Linux /proc,
// Windows Win32_Process, macOS ps). TTS is optional.
const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');

function userError(msg) { const e = new Error(msg); e.userFacing = true; return e; }

const WHISPER_EXE = /(^|[\\/])whisper-server(\.exe)?$/i;
/** A whisper-server's argv -> the URL it answers on (its own defaults when a flag is absent). */
function whisperUrl(argv) {
  const get = (flag, def) => { const i = argv.indexOf(flag); if (i >= 0 && argv[i + 1]) return argv[i + 1]; const eq = argv.find(a => a.startsWith(flag + '=')); return eq ? eq.slice(flag.length + 1) : def; };
  const host = get('--host', '127.0.0.1'), port = get('--port', '8080'), inf = get('--inference-path', '/inference');
  return `http://${host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host}:${port}${inf.startsWith('/') ? inf : '/' + inf}`;
}
/** Windows command line -> argv (CommandLineToArgvW rules, enough for paths and flags). */
function splitWinCmd(cmd) {
  const out = []; let cur = '', q = false, any = false;
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i];
    if (c === '\\') { let n = 0; while (cmd[i] === '\\') { n++; i++; } if (cmd[i] === '"') { cur += '\\'.repeat(n >> 1); if (n % 2) { cur += '"'; any = true; continue; } i--; continue; } cur += '\\'.repeat(n); i--; any = true; continue; }
    if (c === '"') { q = !q; any = true; continue; }
    if (!q && /\s/.test(c)) { if (any) { out.push(cur); cur = ''; any = false; } continue; }
    cur += c; any = true;
  }
  if (any) out.push(cur);
  return out;
}
const runOut = (file, args) => new Promise((resolve) => execFile(file, args, { timeout: 10000, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (err, out) => resolve(err ? '' : String(out))));

/** argv lists of the running whisper-server processes. */
async function whisperProcesses() {
  if (process.platform === 'linux') {
    const found = [];
    let pids = []; try { pids = fs.readdirSync('/proc').filter(d => /^\d+$/.test(d)); } catch { return found; }
    for (const pid of pids) {
      let argv; try { argv = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').filter(Boolean); } catch { continue; }
      if (argv[0] && WHISPER_EXE.test(argv[0])) found.push(argv);
    }
    return found;
  }
  if (process.platform === 'win32') {
    const ps = "[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-CimInstance Win32_Process -Filter \"Name LIKE '%whisper-server%'\" -ErrorAction SilentlyContinue | ForEach-Object { $_.CommandLine }";
    return parseWinWhisper(await runOut('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', ps]));
  }
  return parseMacWhisper(await runOut('/bin/ps', ['-A', '-ww', '-o', 'command=']));
}
function parseWinWhisper(out) { return String(out || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean).map(splitWinCmd).filter(a => a[0] && WHISPER_EXE.test(a[0])); }
/** ps prints argv joined by spaces: the executable may contain spaces, its flags don't. */
function parseMacWhisper(out) {
  const found = [];
  for (const l of String(out || '').split('\n')) {
    const m = l.match(/^(.*?whisper-server)(\s.*)?$/); if (!m || !WHISPER_EXE.test(m[1].trim())) continue;
    found.push([m[1].trim(), ...String(m[2] || '').trim().split(/\s+/).filter(Boolean)]);
  }
  return found;
}

// discovery spawns a process on Windows/macOS: keep the answer for a little while
let discovered = { url: null, at: 0 }, discovering = null;
async function discoverWhisper() {
  if (Date.now() - discovered.at < 20_000) return discovered.url;
  discovering ||= whisperProcesses().then(list => { discovered = { url: list.length ? whisperUrl(list[0]) : null, at: Date.now() }; return discovered.url; })
    .catch(() => null).finally(() => { discovering = null; });
  return discovering;
}

async function sttUrl(settings) {
  const v = settings.get().voice;
  return v.sttUrl && v.sttUrl !== 'auto' ? v.sttUrl : discoverWhisper();
}
/** The same without waiting (for app:state): the last discovery, refreshed in the background. */
function sttUrlCached(settings) {
  const v = settings.get().voice;
  if (v.sttUrl && v.sttUrl !== 'auto') return v.sttUrl;
  discoverWhisper().catch(() => {});
  return discovered.url;
}

function hasFfmpeg() {
  const names = process.platform === 'win32' ? ['ffmpeg.exe'] : ['ffmpeg'];
  return (process.env.PATH || '').split(path.delimiter).filter(Boolean).some(d => names.some(n => { try { fs.accessSync(path.join(d, n), fs.constants.X_OK); return true; } catch { return false; } }));
}

function toWav16k(input) {
  return new Promise((resolve, reject) => {
    const p = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', 'pipe:0', '-ac', '1', '-ar', '16000', '-f', 'wav', 'pipe:1'], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    const out = []; let err = '';
    p.stdout.on('data', d => out.push(d)); p.stderr.on('data', d => { err += d; });
    p.on('error', reject);
    p.on('close', code => code === 0 ? resolve(Buffer.concat(out)) : reject(new Error(err || `ffmpeg ${code}`)));
    p.stdin.end(input);
  });
}

async function transcribe(settings, audio, mime = 'audio/webm') {
  const url = await sttUrl(settings);
  if (!url) throw userError('Ses tanıma sunucusu bulunamadı. Ayarlar → Ses bölümünden bir adres gir (ör. whisper.cpp sunucusu ya da OpenAI uyumlu /v1/audio/transcriptions).');
  let body = Buffer.from(audio), name = 'audio.webm', type = mime;
  if (hasFfmpeg()) { body = await toWav16k(body); name = 'audio.wav'; type = 'audio/wav'; }
  const form = new FormData();
  form.append('file', new Blob([body], { type }), name);
  form.append('model', 'whisper-1');
  form.append('response_format', 'json');
  form.append('temperature', '0');
  const lang = settings.get().voice.sttLanguage;
  if (lang && lang !== 'auto') form.append('language', lang);
  const key = await settings.getSecret('stt');
  let res;
  try { res = await fetch(url, { method: 'POST', body: form, headers: key ? { authorization: `Bearer ${key}` } : {}, signal: AbortSignal.timeout(60000) }); }
  catch { throw userError(`Ses tanıma sunucusuna ulaşılamadı: ${url}`); }
  const txt = await res.text();
  if (!res.ok) throw userError(`Ses tanıma hatası (${res.status}): ${txt.slice(0, 200)}`);
  let text = txt; try { text = JSON.parse(txt).text ?? txt; } catch {}
  return String(text).replace(/\[(BLANK_AUDIO|Music|Müzik)\]/gi, '').trim();
}

async function speak(settings, text) {
  const v = settings.get().voice;
  text = String(text || '').replace(/```[\s\S]*?```/g, ' ').replace(/[*_`#>]/g, '').slice(0, 1200);
  if (!text.trim()) return null;
  if (v.tts === 'piper') {
    if (!v.piperBin || !v.piperModel) throw userError('Piper için program ve ses modeli yolu gerekli (Ayarlar → Ses).');
    return await new Promise((resolve, reject) => {
      const p = spawn(v.piperBin, ['--model', v.piperModel, '--output_file', '-'], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
      const out = []; let err = '';
      p.stdout.on('data', d => out.push(d)); p.stderr.on('data', d => { err += d; });
      p.on('error', e => reject(userError(`Piper çalıştırılamadı: ${e.message}`)));
      p.on('close', code => code === 0 ? resolve({ mime: 'audio/wav', data: Buffer.concat(out) }) : reject(userError(`Piper hatası: ${err.slice(0, 200)}`)));
      p.stdin.end(text);
    });
  }
  if (v.tts === 'openai') {
    if (!v.ttsUrl) throw userError('Konuşma sentezi adresi girilmemiş (Ayarlar → Ses).');
    const key = await settings.getSecret('tts');
    const res = await fetch(v.ttsUrl, {
      method: 'POST', signal: AbortSignal.timeout(60000),
      headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) },
      body: JSON.stringify({ model: v.ttsModel || 'tts-1', voice: v.ttsVoice || 'nova', input: text, response_format: 'mp3' }),
    });
    if (!res.ok) throw userError(`Konuşma sentezi hatası (${res.status})`);
    return { mime: 'audio/mpeg', data: Buffer.from(await res.arrayBuffer()) };
  }
  return null;
}

module.exports = { transcribe, speak, discoverWhisper, sttUrl, sttUrlCached, whisperUrl, splitWinCmd, parseWinWhisper, parseMacWhisper };
