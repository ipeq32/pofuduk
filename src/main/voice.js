// Speech in/out. STT: any OpenAI-compatible /audio/transcriptions endpoint; "auto" finds a
// running whisper.cpp server (e.g. the dikte app's) by reading its command line. TTS is optional.
const fs = require('fs');
const { spawn } = require('child_process');

function userError(msg) { const e = new Error(msg); e.userFacing = true; return e; }

function discoverWhisper() {
  let pids = [];
  try { pids = fs.readdirSync('/proc').filter(d => /^\d+$/.test(d)); } catch { return null; }
  for (const pid of pids) {
    let argv;
    try { argv = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').filter(Boolean); } catch { continue; }
    if (!argv[0] || !/whisper-server$/.test(argv[0])) continue;
    const get = (flag, def) => { const i = argv.indexOf(flag); return i >= 0 && argv[i + 1] ? argv[i + 1] : def; };
    const host = get('--host', '127.0.0.1'), port = get('--port', '8080'), inf = get('--inference-path', '/inference');
    return `http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${port}${inf.startsWith('/') ? inf : '/' + inf}`;
  }
  return null;
}

function sttUrl(settings) {
  const v = settings.get().voice;
  return v.sttUrl && v.sttUrl !== 'auto' ? v.sttUrl : discoverWhisper();
}

function hasFfmpeg() {
  return (process.env.PATH || '').split(':').some(d => { try { fs.accessSync(`${d}/ffmpeg`, fs.constants.X_OK); return true; } catch { return false; } });
}

function toWav16k(input) {
  return new Promise((resolve, reject) => {
    const p = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', 'pipe:0', '-ac', '1', '-ar', '16000', '-f', 'wav', 'pipe:1'], { stdio: ['pipe', 'pipe', 'pipe'] });
    const out = []; let err = '';
    p.stdout.on('data', d => out.push(d)); p.stderr.on('data', d => { err += d; });
    p.on('error', reject);
    p.on('close', code => code === 0 ? resolve(Buffer.concat(out)) : reject(new Error(err || `ffmpeg ${code}`)));
    p.stdin.end(input);
  });
}

async function transcribe(settings, audio, mime = 'audio/webm') {
  const url = sttUrl(settings);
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
      const p = spawn(v.piperBin, ['--model', v.piperModel, '--output_file', '-'], { stdio: ['pipe', 'pipe', 'pipe'] });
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

module.exports = { transcribe, speak, discoverWhisper, sttUrl };
