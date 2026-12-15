import { renderMarkdown, esc } from '../shared/markdown.js';
import { dropdown, initTooltips } from '../shared/controls.js';

const api = window.pofuduk;
const $ = (s) => document.querySelector(s);
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };

let S = null;          // public settings
let busy = false;
let current = null;    // streaming assistant bubble { el, text }
let lastVoice = false; // last message came from the microphone
const toolCards = new Map();
const approvalCards = new Map();

const TOOL_ICON = { run_command: '⌨️', read_file: '📄', list_dir: '📁', find_files: '🔎', write_file: '✏️', open_target: '🔗', web_fetch: '🌐',
  clipboard_read: '📋', clipboard_write: '📋', system_info: '💻', notify: '🔔', set_timer: '⏰', panda_action: '🐼' };
const SUGGESTIONS = [
  'İndirilenler klasörümde neler var?',
  'Bilgisayarımın durumu nasıl? (disk, bellek)',
  '10 dakika sonra bana su içmeyi hatırlat',
  'Bana bir dans göster 💃',
  'Projeler klasöründeki son değişen dosyaları bul',
];

// ---------------------------------------------------------------------------------------------
function scrollDown(force) {
  const m = $('#scroll');
  if (force || m.scrollHeight - m.scrollTop - m.clientHeight < 140) m.scrollTop = m.scrollHeight;
}
function updateEmpty() { $('#empty').hidden = $('#messages').children.length > 0; }

function addUser(text) {
  const b = el('div', 'msg user'); b.textContent = text;
  $('#messages').append(b); updateEmpty(); scrollDown(true);
}
function addNote(text, cls = 'note') { const b = el('div', `msg ${cls}`); b.textContent = text; $('#messages').append(b); updateEmpty(); scrollDown(); return b; }

// Claude Code missing or signed out (someone who uses Claude in the desktop app or on claude.ai):
// one button opens a terminal that installs it with Anthropic's own command and signs in
async function claudeSetupCard() {
  const info = await api.invoke('setup:claude').catch(() => null);
  if (!info) return;
  const card = el('div', 'approval setup');
  const q = el('div', 'q'); q.textContent = info.installed ? 'Claude Code’a giriş yap' : 'Claude Code’u kur ve giriş yap';
  const why = el('div', 'meta');
  why.textContent = info.installed
    ? 'Claude Code bu bilgisayarda kurulu ama giriş yapılmamış. Düğme Claude Code’u bir terminal penceresinde açar; tarayıcıda Claude hesabınla giriş yap. Claude Pro, Max ya da üstü bir plan gerekir.'
    : 'Pofuduk Claude aboneliğini Claude Code üzerinden kullanır. Claude’u masaüstü uygulamasında ya da claude.ai’de kullanıyorsan Claude Code’u bir kez kurup giriş yapman yeter; Claude Pro, Max ya da üstü bir plan gerekir. Düğme bir terminal penceresi açar ve Anthropic’in şu resmi komutlarını çalıştırır:';
  const pre = el('pre'); pre.textContent = info.command;
  const actions = el('div', 'actions');
  const go = el('button', 'btn primary'); go.type = 'button'; go.textContent = q.textContent;
  const result = el('div', 'result');
  go.addEventListener('click', async () => {
    go.disabled = true;
    const r = await api.invoke('setup:claude', 'open').catch(() => null);
    result.textContent = r?.opened
      ? 'Terminal açıldı. Giriş bitince terminali kapatıp mesajını yeniden gönder.'
      : 'Terminal penceresi açılamadı. Yukarıdaki komutları bir terminale yapıştırıp çalıştır, sonra mesajını yeniden gönder.';
    go.disabled = false;
  });
  actions.append(go);
  card.append(q, why, pre, actions, result);
  $('#messages').append(card); updateEmpty(); scrollDown();
}

function startAssistant() {
  if (current && !current.text) return current;
  const b = el('div', 'msg assistant', '<span class="typing"><i></i><i></i><i></i></span>');
  $('#messages').append(b); updateEmpty(); scrollDown();
  current = { el: b, text: '' };
  return current;
}
let renderQueued = false;
function appendText(delta) {
  if (!current) startAssistant();
  current.text += delta;
  if (!renderQueued) { renderQueued = true; requestAnimationFrame(() => { renderQueued = false; if (current) { current.el.innerHTML = renderMarkdown(current.text); scrollDown(); } }); }
}
function endAssistant(text) {
  if (!current) return;
  if (text != null) current.text = text;
  if (!current.text.trim()) current.el.remove(); else current.el.innerHTML = renderMarkdown(current.text);
  current = null; updateEmpty();
}

function toolCard(id, name, desc) {
  let c = toolCards.get(id);
  if (!c) {
    c = el('div', 'tool');
    c.innerHTML = `<div class="head"><span class="ico">${TOOL_ICON[name] || '🛠️'}</span><span class="title"></span><span class="arg"></span><span class="st"></span></div><div class="body"><pre></pre></div>`;
    c.querySelector('.head').addEventListener('click', () => c.classList.toggle('open'));
    toolCards.set(id, c);
    // keep tool cards before the next assistant bubble that is still empty
    if (current && !current.text) current.el.before(c); else $('#messages').append(c);
  }
  if (desc) { c.querySelector('.title').textContent = desc.title || name; c.querySelector('.arg').textContent = (desc.code || '').split('\n')[0]; c.title = desc.code || ''; }
  else if (!c.querySelector('.title').textContent) c.querySelector('.title').textContent = name;
  updateEmpty(); scrollDown();
  return c;
}
function setToolStatus(c, status, text) {
  const st = c.querySelector('.st');
  st.className = 'st ' + ({ ok: 'ok', error: 'err', denied: 'err', running: 'run', waiting: 'wait' }[status] || '');
  st.innerHTML = { ok: '✓', error: '✗ hata', denied: '✗ reddedildi', running: '<span class="spin"></span>', waiting: 'izin bekliyor' }[status] || '';
  if (text != null) c.querySelector('pre').textContent = text;
}

function approvalCard(a) {
  if (approvalCards.has(a.id)) return;
  const c = el('div', `approval${a.danger ? ' danger' : ''}`);
  const warnings = (a.warnings || []).map(w => `<div class="warn">⚠️ ${esc(w)}</div>`).join('');
  c.innerHTML = `<div class="q">${a.danger ? '⚠️' : '🐼'} ${esc(S?.general?.name || 'Pofuduk')} izin istiyor: ${esc(a.desc?.title || a.tool)}</div>
    ${a.desc?.code ? `<pre>${esc(a.desc.code)}</pre>` : ''}
    ${a.desc?.preview ? `<div class="meta">İçerik önizleme:</div><pre>${esc(a.desc.preview)}</pre>` : ''}
    ${a.desc?.meta ? `<div class="meta">${esc(a.desc.meta)}</div>` : ''}
    ${warnings}
    <div class="actions">
      <button class="btn primary" data-d="allow">İzin ver</button>
      ${a.danger ? '' : '<button class="btn" data-d="allow_task">Bu görev boyunca izin ver</button>'}
      <button class="btn danger" data-d="deny">Reddet</button>
    </div><div class="result" hidden></div>`;
  c.querySelectorAll('[data-d]').forEach(b => b.addEventListener('click', async () => {
    c.querySelectorAll('button').forEach(x => { x.disabled = true; });
    await api.invoke('chat:approve', a.id, b.dataset.d);
  }));
  approvalCards.set(a.id, c);
  $('#messages').append(c); updateEmpty(); scrollDown(true);
  setStatus();
}
function resolveApproval(id, decision) {
  const c = approvalCards.get(id); if (!c) return;
  c.classList.add('done');
  const r = c.querySelector('.result'); r.hidden = false;
  r.textContent = decision === 'deny' ? '✗ Reddedildi' : decision === 'allow_task' ? '✓ Bu görev boyunca izin verildi' : '✓ İzin verildi';
  approvalCards.delete(id);
  setStatus();
}

function setStatus() {
  const waiting = approvalCards.size > 0;
  $('#dot').className = 'dot' + (waiting ? ' wait' : busy ? ' busy' : '');
  $('#statusText').textContent = waiting ? 'izin bekliyor' : busy ? 'çalışıyor…' : 'hazır';
  $('#sendBtn').hidden = busy; $('#stopBtn').hidden = !busy;
}
function setBusy(b) { busy = b; setStatus(); }

function showError(msg) {
  const e = $('#errorBanner');
  e.textContent = msg; e.hidden = !msg;
  if (msg) setTimeout(() => { if (e.textContent === msg) e.hidden = true; }, 9000);
}

// ---------------------------------------------------------------------------------------------
async function send(text, fromVoice = false) {
  text = (text ?? $('#input').value).trim();
  if (!text || busy) return;
  lastVoice = fromVoice;
  $('#input').value = ''; autosize();
  addUser(text);
  const r = await api.invoke('chat:send', text);
  if (r?.error) { addNote(r.error, 'error'); }
}

function renderTranscript(t) {
  $('#messages').innerHTML = ''; toolCards.clear(); approvalCards.clear(); current = null;
  const results = new Map();
  for (const m of t.messages) if (m.role === 'tool') results.set(m.toolCallId, m);
  for (const m of t.messages) {
    if (m.role === 'user') addUser(m.text);
    else if (m.role === 'assistant') {
      if (m.text?.trim()) { const b = el('div', 'msg assistant'); b.innerHTML = renderMarkdown(m.text); $('#messages').append(b); }
      for (const tc of m.toolCalls || []) {
        const c = toolCard(tc.id, tc.name, tc.desc); const r = results.get(tc.id);
        setToolStatus(c, r ? (r.isError ? 'error' : 'ok') : 'error', r?.content ?? '');
      }
    }
  }
  for (const a of t.approvals || []) approvalCard(a);
  setBusy(t.busy);
  renderTasks(t.tasks || []);
  updateEmpty(); scrollDown(true);
}

function renderTasks(tasks) {
  const list = $('#taskList'); list.innerHTML = '';
  if (!tasks.length) { list.innerHTML = '<div class="task"><span class="ts">Henüz görev yok.</span></div>'; return; }
  for (const t of [...tasks].reverse()) {
    const icon = { running: '<span class="spin"></span>', done: '✅', error: '⚠️', stopped: '⏹️' }[t.status] || '•';
    const dur = t.endedAt ? Math.max(1, Math.round((t.endedAt - t.startedAt) / 1000)) + ' sn' : 'sürüyor';
    const when = new Date(t.startedAt).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
    const d = el('div', 'task', `<span class="ti">${icon}</span><div><div class="tt">${esc(t.title)}</div><div class="ts">${when} · ${dur}${t.summary ? ' · ' + esc(t.summary.slice(0, 140)) : ''}</div></div>`);
    list.append(d);
  }
}

// ---------------------------------------------------------------------------------------------
api.on('agent:event', (ev) => {
  switch (ev.type) {
    case 'reset': renderTranscript({ messages: [], approvals: [], busy: false, tasks: [] }); break;
    case 'task-start': setBusy(true); startAssistant(); refreshTasks(); break;
    case 'assistant-start': startAssistant(); break;
    case 'text': appendText(ev.delta); break;
    case 'assistant-end': {
      endAssistant(ev.text ?? undefined);
      for (const tc of ev.toolCalls || []) setToolStatus(toolCard(tc.id, tc.name), 'running');
      break;
    }
    case 'tool-start': { const c = toolCard(ev.id, ev.name, ev.desc); setToolStatus(c, ev.status, ev.reason ?? null); if (busy && ev.status === 'running') startAssistant(); break; }
    case 'tool-end': { const c = toolCard(ev.id, ev.name); setToolStatus(c, ev.ok ? 'ok' : 'error', ev.output); break; }
    case 'approval': approvalCard(ev.approval); break;
    case 'approval-resolved': resolveApproval(ev.id, ev.decision); break;
    case 'task-end': {
      if (current && !current.text) { current.el.remove(); current = null; }
      setBusy(false);
      if (ev.task.status === 'error' && ev.error) addNote(ev.error, 'error');
      if (ev.task.status === 'error' && ev.setup === 'claude-code') claudeSetupCard();
      if (ev.task.status === 'stopped') addNote('Görev durduruldu.');
      refreshTasks();
      if (lastVoice && ev.task.status === 'done') speakLast();
      break;
    }
  }
});

async function refreshTasks() {
  const t = await api.invoke('chat:transcript');
  if (t && !t.error) renderTasks(t.tasks || []);
}

// ---------------------------------------------------------------------------------------------
// voice
let rec = null, chunks = [], recStart = 0, recTimer = null, holdTimer = null, holding = false;
async function startRec() {
  if (rec) return;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } });
    const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : 'audio/webm';
    rec = new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: 48000 });
    chunks = [];
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    rec.onstop = async () => {
      stream.getTracks().forEach(t => t.stop());
      clearInterval(recTimer); $('#rec').hidden = true; $('#micBtn').classList.remove('recording');
      const blob = new Blob(chunks, { type: mime }); rec = null;
      if (Date.now() - recStart < 400 || blob.size < 1500) return;
      $('#hint').textContent = 'Yazıya çeviriyorum…';
      const r = await api.invoke('voice:transcribe', new Uint8Array(await blob.arrayBuffer()), mime);
      $('#hint').textContent = 'Enter gönderir · Shift+Enter yeni satır';
      if (r?.error) return showError(r.error);
      const text = (r.text || '').trim();
      if (!text) return showError('Ses anlaşılamadı, tekrar dener misin?');
      if (S?.voice?.autoSend) send(text, true);
      else { $('#input').value = ($('#input').value + ' ' + text).trim(); autosize(); $('#input').focus(); }
    };
    rec.start(250); recStart = Date.now();
    $('#rec').hidden = false; $('#micBtn').classList.add('recording');
    recTimer = setInterval(() => { const s = Math.floor((Date.now() - recStart) / 1000); $('#recTime').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; if (s >= 120) stopRec(); }, 250);
  } catch (e) {
    showError('Mikrofona erişilemedi: ' + (e.message || e.name));
  }
}
function stopRec() { if (rec && rec.state !== 'inactive') rec.stop(); }
$('#micBtn').addEventListener('pointerdown', () => { holding = false; holdTimer = setTimeout(() => { holding = true; startRec(); }, 350); });
$('#micBtn').addEventListener('pointerup', () => {
  clearTimeout(holdTimer);
  if (holding) { stopRec(); holding = false; return; }
  if (rec) stopRec(); else startRec();
});
$('#micBtn').addEventListener('pointerleave', () => { clearTimeout(holdTimer); if (holding) { stopRec(); holding = false; } });

async function speakLast() {
  const tts = S?.voice?.tts;
  if (tts !== 'piper' && tts !== 'openai') return;
  const msgs = [...document.querySelectorAll('.msg.assistant')];
  const text = msgs[msgs.length - 1]?.innerText;
  if (!text) return;
  const r = await api.invoke('voice:speak', text);
  if (r?.error) return showError(r.error);
  if (!r?.data) return;
  const url = URL.createObjectURL(new Blob([r.data], { type: r.mime }));
  const a = new Audio(url); a.volume = S?.sounds?.volume ?? 0.8; a.onended = () => URL.revokeObjectURL(url); a.play().catch(() => {});
}

// ---------------------------------------------------------------------------------------------
// model picker
// Codex with no model set uses its newest fast, cheap model
const modelLabel = (p, none) => p.model || (p.type === 'codex' ? 'en hızlı ve ucuz model' : none);
async function openModelPop() {
  const pop = $('#modelPop');
  if (!pop.hidden) { pop.hidden = true; return; }
  pop.innerHTML = '';
  for (const p of S.model.providers) {
    const row = el('div', `prov${p.id === S.model.active ? ' active' : ''}`);
    const needsKey = p.type === 'anthropic' || /api\.openai\.com/.test(p.baseUrl);
    row.innerHTML = `<div class="grow"><div class="pn">${esc(p.name)}</div><div class="pm">${esc(modelLabel(p, 'model seçilmedi'))}${needsKey && !p.hasKey ? ' · anahtar yok' : ''}</div></div>${p.id === S.model.active ? '✓' : ''}`;
    row.addEventListener('click', async (e) => {
      if (e.target.closest('[data-control]') || row.querySelector('.pf-select')) return;
      const dd = dropdown({ value: p.model || '', options: p.model ? [[p.model, p.model]] : [], placeholder: 'modeller yükleniyor…', className: 'model-dd',
        onChange: async (v) => { if (v) { await api.invoke('chat:set-active', p.id, v); pop.hidden = true; } } });
      const note = el('div', 'pm'); row.querySelector('.grow').append(dd, note);
      const r = await api.invoke('settings:models', p.id);
      const models = r?.models || [];
      if (r?.error || !models.length) { dd.setOptions(p.model ? [[p.model, p.model]] : [], p.model || ''); note.textContent = r?.error || 'model listesi alınamadı'; }
      else dd.setOptions(models.map(m => [m, m]), p.model || '');
      if (p.model || p.type === 'codex') await api.invoke('chat:set-active', p.id, p.model || '');
    });
    pop.append(row);
  }
  const foot = el('div', 'foot', 'Anahtarlar ve yeni sağlayıcılar: <a id="toModelSettings">Ayarlar → Model</a>');
  pop.append(foot);
  foot.querySelector('a').addEventListener('click', () => { pop.hidden = true; api.invoke('open:settings', 'model'); });
  pop.hidden = false;
}
document.addEventListener('click', (e) => { if (!e.target.closest('#modelPop, #modelChip, #pf-layer')) $('#modelPop').hidden = true; });
initTooltips();

function applySettings(s) {
  S = s;
  $('#name').textContent = s.general.name; $('#emptyName').textContent = s.general.name;
  document.title = `${s.general.name} — Sohbet`;
  $('#input').placeholder = `${s.general.nickname || s.general.name}'ya bir şey söyle…`;
  const p = s.model.providers.find(x => x.id === s.model.active) || s.model.providers[0];
  $('#modelName').textContent = `${p.name.replace(/\s*\(.*\)$/, '')} · ${p.model || (p.type === 'codex' ? 'hızlı model' : '?')}`;
  $('#pinBtn').classList.toggle('on', !!s.pet.chatPinned);
}

// ---------------------------------------------------------------------------------------------
function autosize() { const t = $('#input'); t.style.height = 'auto'; t.style.height = Math.min(160, t.scrollHeight) + 'px'; }
$('#input').addEventListener('input', autosize);
$('#input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
  if (e.key === 'Escape') api.invoke('win:close');
});
$('#sendBtn').addEventListener('click', () => send());
$('#stopBtn').addEventListener('click', () => api.invoke('chat:stop'));
$('#closeBtn').addEventListener('click', () => api.invoke('win:close'));
$('#minBtn').addEventListener('click', () => api.invoke('win:minimize'));
$('#settingsBtn').addEventListener('click', () => api.invoke('open:settings'));
$('#newBtn').addEventListener('click', async () => { if (busy) return showError('Önce görevin bitmesini bekle ya da durdur.'); await api.invoke('chat:new'); });
$('#pinBtn').addEventListener('click', () => api.invoke('chat:pin', !S.pet.chatPinned));
$('#tasksBtn').addEventListener('click', () => { const t = $('#tasks'); t.hidden = !t.hidden; $('#tasksBtn').classList.toggle('on', !t.hidden); if (!t.hidden) { refreshTasks(); $('#scroll').scrollTop = 0; } });
$('#modelChip').addEventListener('click', openModelPop);
$('#messages').addEventListener('click', (e) => {
  const a = e.target.closest('a[data-link]');
  if (a) { e.preventDefault(); api.invoke('chat:open-link', a.dataset.link); return; }
  const copy = e.target.closest('.copy');
  if (copy) { navigator.clipboard.writeText(copy.nextElementSibling.textContent); copy.textContent = '✓'; setTimeout(() => { copy.textContent = '⧉'; }, 1200); }
});
api.on('settings:changed', applySettings);

(async function init() {
  const state = await api.invoke('app:state');
  applySettings(state.settings);
  const img = $('#avatarImg');
  img.onload = () => { img.hidden = false; $('#avatarEmoji')?.remove(); };
  img.onerror = () => { if (!img.src.includes('data-icons')) img.src = 'app://pofuduk/data-icons/icon-64.png'; };
  img.src = 'app://pofuduk/assets/icons/icon-64.png';
  const chips = $('#chips');
  for (const s of SUGGESTIONS) { const c = el('button', 'chip'); c.textContent = s; c.addEventListener('click', () => send(s)); chips.append(c); }
  const t = await api.invoke('chat:transcript');
  renderTranscript(t);
  $('#input').focus();
})();
