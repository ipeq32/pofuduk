// Pofuduk — main process entry.
const fs = require('fs');
const path = require('path');
const { app, ipcMain, Menu, Tray, Notification, nativeImage, globalShortcut, dialog, shell, session, screen } = require('electron');

// ---- GPU choice must happen before Chromium starts its GPU process ----------------
// The pet is tiny, so the integrated GPU (Mesa) is the cheapest and avoids waking the dGPU.
app.setName('pofuduk');
if (process.env.POFUDUK_PROFILE) app.setPath('userData', process.env.POFUDUK_PROFILE); // isolated test profiles
(function chooseGpu() {
  let gpu = 'igpu';
  try { gpu = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'settings.json'), 'utf8')).appearance?.gpu || gpu; } catch {}
  if (process.env.POFUDUK_GPU) gpu = process.env.POFUDUK_GPU;
  const mesa = '/usr/share/glvnd/egl_vendor.d/50_mesa.json';
  if (gpu === 'igpu' && fs.existsSync(mesa)) {
    // WebGL renders on the iGPU off-screen; the tiny windows are composited in software, which
    // avoids presenting through a GPU that XWayland may not share (hybrid NVIDIA laptops/desktops).
    app.commandLine.appendSwitch('disable-gpu-compositing');
  }
  if (gpu === 'igpu' && fs.existsSync(mesa) && process.env.__EGL_VENDOR_LIBRARY_FILENAMES !== mesa) {
    // Chromium's GPU process reads the GL vendor at its own start-up, which can happen before
    // this script runs, so the variables must be in the environment from the very beginning.
    // bin/pofuduk sets them; when started another way, restart once with them set.
    if (!process.env.POFUDUK_REEXEC) {
      const env = { ...process.env, __GLX_VENDOR_LIBRARY_NAME: 'mesa', __EGL_VENDOR_LIBRARY_FILENAMES: mesa, POFUDUK_REEXEC: '1' };
      require('child_process').spawn(process.execPath, process.argv.slice(1), { env, stdio: 'inherit', detached: true }).unref();
      process.exit(0);
    }
  } else if (gpu === 'software') {
    app.commandLine.appendSwitch('use-angle', 'swiftshader');
    app.commandLine.appendSwitch('enable-unsafe-swiftshader');
  }
})();
if (process.env.POFUDUK_DEBUG_PORT) app.commandLine.appendSwitch('remote-debugging-port', process.env.POFUDUK_DEBUG_PORT); // tests only
if (!app.commandLine.hasSwitch('ozone-platform')) app.commandLine.appendSwitch('ozone-platform', 'x11');
app.commandLine.appendSwitch('disable-features', 'HardwareMediaKeyHandling,MediaSessionService');

const protocolMod = require('./protocol');
protocolMod.registerSchemes();

const { Settings } = require('./settings');
const { Windows } = require('./windows');
const { Agent } = require('./agent/agent');
const llm = require('./llm');
const voice = require('./voice');
const desktop = require('./desktop');

if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }

const ICON_DIR = path.join(protocolMod.ROOT, 'assets', 'icons');
let settings, win, agent, tray;
const timers = new Set();

// ---- helpers -------------------------------------------------------------------------
function petSend(msg) { win?.pet?.webContents.send('pet:command', msg); }
function iconFile(name) {
  for (const dir of [ICON_DIR, settings && path.join(settings.dir, 'icons')]) { if (!dir) continue; const f = path.join(dir, name); if (fs.existsSync(f)) return f; }
  return undefined;
}

// No packaged icons yet? The pet renders its own face once; we keep it in the data folder.
function saveGeneratedIcon(dataUrl) {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/png;base64,') || dataUrl.length > 2_000_000) return;
  const img = nativeImage.createFromDataURL(dataUrl);
  if (img.isEmpty()) return;
  const dir = path.join(settings.dir, 'icons'); fs.mkdirSync(dir, { recursive: true });
  for (const size of [256, 128, 64, 48, 22]) fs.writeFileSync(path.join(dir, size === 22 ? 'tray-22.png' : `icon-${size}.png`), img.resize({ width: size, height: size, quality: 'best' }).toPNG());
  win.iconPath = iconFile('icon-256.png');
  if (!tray) createTray();
}

function systemNotify(title, body, onClick) {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title, body: body || '', icon: iconFile('icon-256.png'), silent: true });
  if (onClick) n.on('click', onClick);
  n.show();
}

function pandaAction(action) { petSend({ type: 'action', action }); }

function setTimer(sec, message) {
  const t = setTimeout(() => {
    timers.delete(t);
    const n = settings.get().notifications;
    petSend({ type: 'celebrate', kind: 'reminder', text: '⏰', title: message });
    if (n.system) systemNotify(`${settings.get().general.name}: hatırlatma`, message, () => win.openChat());
    if (n.banner) win.showBanner({ kind: 'reminder', title: 'Hatırlatma', text: message, seconds: n.bannerSeconds });
  }, sec * 1000);
  timers.add(t);
}

function sentenceSummary(text, max = 150) {
  const clean = String(text || '').replace(/```[\s\S]*?```/g, '').replace(/[*_`#>|]/g, '').replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max); const i = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
  return (i > 40 ? cut.slice(0, i + 1) : cut.replace(/\s+\S*$/, '') + '…');
}

// ---- agent events -> windows --------------------------------------------------------------
function onAgentEvent(ev) {
  win.chat?.webContents.send('agent:event', ev);
  const s = settings.get();
  const away = !win.chatIsActive();
  switch (ev.type) {
    case 'task-start': petSend({ type: 'status', status: 'working' }); refreshTray(); break;
    case 'text': petSend({ type: 'talking' }); break;
    case 'approval': {
      petSend({ type: 'status', status: 'waiting' });
      if (away && s.notifications.approvalAlert) {
        petSend({ type: 'celebrate', kind: 'approval', text: '?', title: ev.approval.desc?.title || 'İzin gerekiyor' });
        if (s.notifications.system) systemNotify(`${s.general.name} izin istiyor`, `${ev.approval.desc?.title}: ${ev.approval.desc?.code || ''}`.slice(0, 200), () => win.openChat());
      }
      break;
    }
    case 'approval-resolved': if (agent.isBusy()) petSend({ type: 'status', status: 'working' }); break;
    case 'task-end': {
      refreshTray();
      const failed = ev.task.status === 'error';
      if (ev.task.status === 'stopped') { petSend({ type: 'status', status: 'idle' }); break; }
      const n = s.notifications;
      const summary = failed ? ev.error : sentenceSummary(ev.task.summary);
      if (n.onlyWhenAway && !away) {
        petSend({ type: 'status', status: 'idle' });
        petSend({ type: 'react', kind: failed ? 'sad' : 'happy' });
        break;
      }
      if (n.sign) petSend({ type: 'celebrate', kind: failed ? 'error' : 'done', text: failed ? 'Olmadı' : 'Bitti!', title: ev.task.title, say: summary, sound: n.sound });
      else { petSend({ type: 'status', status: 'idle' }); if (n.sound) petSend({ type: 'sound', name: failed ? 'error' : 'taskDone' }); }
      if (n.system) systemNotify(failed ? `${s.general.name}: görev tamamlanamadı` : `${s.general.name}: görev bitti!`, `${ev.task.title}\n${summary}`.slice(0, 300), () => win.openChat());
      if (n.banner) win.showBanner({ kind: failed ? 'error' : 'done', title: failed ? 'Görev tamamlanamadı' : 'Görev bitti!', text: ev.task.title, summary, seconds: n.bannerSeconds });
      break;
    }
  }
}

// ---- tray & menus ----------------------------------------------------------------------------
function trayMenu() {
  const s = settings.get();
  return Menu.buildFromTemplate([
    { label: `${s.general.name}${agent?.isBusy() ? ' — çalışıyor…' : ''}`, enabled: false },
    { label: 'Sohbeti aç', click: () => win.openChat() },
    { label: win?.pet?.isVisible() ? 'Pandayı gizle' : 'Pandayı göster', click: () => togglePet() },
    { type: 'separator' },
    { label: 'Sesler', type: 'checkbox', checked: s.sounds.enabled, click: (i) => settings.set({ sounds: { enabled: i.checked } }) },
    { label: 'Ekranda dolaşsın', type: 'checkbox', checked: s.behavior.wander, click: (i) => settings.set({ behavior: { wander: i.checked } }) },
    { type: 'separator' },
    { label: 'Ayarlar', click: () => win.openSettings() },
    { label: 'Çıkış', click: () => app.quit() },
  ]);
}
function refreshTray() { if (tray) { tray.setContextMenu(trayMenu()); tray.setToolTip(`${settings.get().general.name}${agent?.isBusy() ? ' — çalışıyor' : ''}`); } }
function createTray() {
  const f = iconFile('tray-22.png') || iconFile('icon-64.png');
  if (!f) return;
  tray = new Tray(nativeImage.createFromPath(f));
  tray.on('click', () => win.toggleChat());
  refreshTray();
}

let hideTimer = null;
function togglePet(force) {
  if (!win.pet) return;
  const show = force ?? !win.pet.isVisible();
  clearTimeout(hideTimer);
  if (show) win.pet.showInactive(); else win.pet.hide();
  refreshTray();
}
function hideFor(minutes) {
  togglePet(false);
  if (minutes) hideTimer = setTimeout(() => togglePet(true), minutes * 60000);
}

function petMenu() {
  const s = settings.get();
  return Menu.buildFromTemplate([
    { label: 'Sohbet et', click: () => win.openChat() },
    { label: 'Oyna', submenu: [
      { label: 'Dans et 💃', click: () => pandaAction('dance') },
      { label: 'El salla 👋', click: () => pandaAction('wave') },
      { label: 'Zıpla', click: () => pandaAction('jump') },
      { label: 'Bambu ye 🎋', click: () => pandaAction('eat') },
      { label: 'Kendi etrafında dön', click: () => pandaAction('spin') },
      { label: 'Yürüyüşe çık', click: () => pandaAction('walk') },
      { label: 'Uyu 💤', click: () => pandaAction('sleep') },
      { label: 'Uyan', click: () => pandaAction('wake') },
    ] },
    { type: 'separator' },
    { label: 'Ekranda dolaşsın', type: 'checkbox', checked: s.behavior.wander, click: (i) => settings.set({ behavior: { wander: i.checked } }) },
    { label: 'Yerçekimi', type: 'checkbox', checked: s.behavior.gravity, click: (i) => settings.set({ behavior: { gravity: i.checked } }) },
    { label: 'Sesler', type: 'checkbox', checked: s.sounds.enabled, click: (i) => settings.set({ sounds: { enabled: i.checked } }) },
    { label: 'Bir süre gizle', submenu: [
      { label: '15 dakika', click: () => hideFor(15) }, { label: '1 saat', click: () => hideFor(60) }, { label: 'Ben açana kadar (tepsi simgesi)', click: () => hideFor(0) },
    ] },
    { type: 'separator' },
    ...(agent.isBusy() ? [{ label: 'Görevi durdur', click: () => agent.stop() }, { type: 'separator' }] : []),
    { label: 'Ayarlar', click: () => win.openSettings() },
    { label: 'Çıkış', click: () => app.quit() },
  ]);
}

// ---- shortcuts & CLI -----------------------------------------------------------------------
function registerShortcut() {
  globalShortcut.unregisterAll();
  const acc = settings.get().general.shortcutChat;
  if (!acc) return;
  try { globalShortcut.register(acc, () => win.toggleChat()); } catch {}
}

function handleArgv(argv) {
  const get = (flag) => { const i = argv.findIndex(a => a === flag || a.startsWith(flag + '=')); if (i < 0) return null; return argv[i].includes('=') ? argv[i].split('=').slice(1).join('=') : (argv[i + 1] || ''); };
  if (argv.includes('--chat')) win.openChat();
  if (argv.includes('--settings')) win.openSettings();
  if (argv.includes('--toggle')) togglePet();
  const task = get('--task');
  if (task) { try { agent.send(task); } catch (e) { systemNotify(settings.get().general.name, e.message); } }
}

// ---- IPC ------------------------------------------------------------------------------------
const ACCESS = {
  pet: new Set(['app:state', 'pet:drag-start', 'pet:drag-move', 'pet:drag-end', 'pet:walk', 'pet:stop-walk', 'pet:menu', 'pet:open-chat', 'pet:shape', 'voice:speak', 'sound:custom', 'pet:icon']),
  chat: new Set(['app:state', 'win:close', 'win:minimize', 'chat:send', 'chat:stop', 'chat:new', 'chat:transcript', 'chat:approve', 'chat:set-active', 'chat:pin', 'voice:transcribe', 'voice:speak', 'open:settings', 'pet:action', 'chat:open-link', 'settings:models']),
  settings: new Set(['app:state', 'win:close', 'win:minimize', 'settings:set', 'settings:set-secret', 'settings:models', 'settings:audit', 'settings:pick-file', 'settings:pick-folder', 'settings:desktop', 'settings:open-data', 'settings:whisper', 'settings:test-sound', 'pet:action', 'settings:reset-position']),
  banner: new Set(['banner:click', 'banner:done']),
};

function handle(channel, fn) {
  ipcMain.handle(channel, async (e, ...args) => {
    const kind = win.kindOf(e.sender);
    if (!kind || !e.senderFrame?.url.startsWith('app://pofuduk/') || !ACCESS[kind].has(channel)) throw new Error('not allowed');
    try { const r = await fn({ kind, sender: e.sender }, ...args); try { return structuredClone(r); } catch { return undefined; } }
    catch (err) { return { error: err.userFacing ? err.message : `Hata: ${err.message}` }; }
  });
}

function appState(kind) {
  return {
    kind, settings: settings.publicView(), busy: agent.isBusy(), tasks: agent.tasks.slice(-20),
    approvals: agent.pendingApprovals(), whisper: voice.sttUrl(settings),
    desktop: { autostart: desktop.hasAutostart(), menu: desktop.hasMenuEntry() },
  };
}

function registerIpc() {
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  handle('app:state', ({ kind }) => appState(kind));
  handle('win:close', ({ sender }) => { require('electron').BrowserWindow.fromWebContents(sender)?.close(); });
  handle('win:minimize', ({ sender }) => { require('electron').BrowserWindow.fromWebContents(sender)?.minimize(); });

  handle('pet:drag-start', (_, ox, oy) => win.dragStart(num(ox), num(oy)));
  handle('pet:drag-move', (_, sx, sy) => win.dragMove(num(sx), num(sy)));
  handle('pet:drag-end', (_, vx) => win.dragEnd(num(vx)));
  handle('pet:walk', (_, dir, dist, explicit) => win.walkTo(Math.sign(num(dir)) || 1, Math.min(Math.max(num(dist), 40), 900), explicit === true));
  handle('pet:stop-walk', () => win.stopWalk());
  handle('pet:menu', () => { petMenu().popup({ window: win.pet }); });
  handle('pet:open-chat', () => win.openChat());
  handle('pet:shape', (_, rects) => {
    if (!Array.isArray(rects) || rects.length > 8) return;
    const [w, h] = win.pet.getSize();
    const clean = rects.map(r => ({ x: Math.max(0, Math.round(num(r.x))), y: Math.max(0, Math.round(num(r.y))), width: Math.round(num(r.width)), height: Math.round(num(r.height)) }))
      .filter(r => r.width > 0 && r.height > 0).map(r => ({ ...r, width: Math.min(r.width, w - r.x), height: Math.min(r.height, h - r.y) }));
    win.pet.setShape(clean.length ? clean : [{ x: 0, y: 0, width: w, height: h }]);
  });
  handle('pet:action', (_, action) => pandaAction(String(action)));
  handle('pet:icon', (_, dataUrl) => saveGeneratedIcon(dataUrl));

  handle('chat:send', (_, text) => { const t = agent.send(String(text || '').slice(0, 20000)); return { task: t }; });
  handle('chat:stop', () => agent.stop());
  handle('chat:new', () => agent.newConversation());
  handle('chat:transcript', () => ({ messages: agent.transcript(), approvals: agent.pendingApprovals(), busy: agent.isBusy(), tasks: agent.tasks.slice(-20) }));
  handle('chat:approve', (_, id, decision) => agent.approve(String(id), String(decision)));
  handle('chat:set-active', (_, providerId, model) => {
    const s = settings.get();
    const providers = s.model.providers.map(p => p.id === providerId && typeof model === 'string' && model ? { ...p, model } : p);
    if (!providers.some(p => p.id === providerId)) throw new Error('bilinmeyen sağlayıcı');
    settings.set({ model: { active: providerId, providers } });
  });
  handle('chat:pin', (_, on) => { settings.set({ pet: { chatPinned: !!on } }); win.chat?.setAlwaysOnTop(!!on); });
  handle('chat:open-link', (_, url) => {
    let u; try { u = new URL(String(url)); } catch { throw new Error('geçersiz adres'); }
    if (!['http:', 'https:'].includes(u.protocol)) throw new Error('yalnızca http/https');
    shell.openExternal(u.toString());
  });
  handle('open:settings', (_, tab) => win.openSettings(typeof tab === 'string' ? tab : undefined));

  handle('voice:transcribe', async (_, data, mime) => {
    if (!(data instanceof Uint8Array) && !(data instanceof ArrayBuffer)) throw new Error('ses verisi geçersiz');
    if (data.byteLength > 30 * 1024 * 1024) throw new Error('kayıt çok uzun');
    return { text: await voice.transcribe(settings, Buffer.from(data), String(mime || 'audio/webm')) };
  });
  handle('voice:speak', async (_, text) => {
    const r = await voice.speak(settings, String(text || ''));
    return r ? { mime: r.mime, data: new Uint8Array(r.data) } : null;
  });
  handle('sound:custom', () => {
    const f = settings.get().sounds.customTaskDoneFile;
    if (!f || !fs.existsSync(f) || fs.statSync(f).size > 5 * 1024 * 1024) return null;
    return new Uint8Array(fs.readFileSync(f));
  });

  handle('settings:set', (_, patch) => { settings.set(patch); return settings.publicView(); });
  handle('settings:set-secret', async (_, id, value) => { await settings.setSecret(String(id), String(value || '')); return settings.publicView(); });
  handle('settings:models', async (_, providerId) => {
    const p = settings.get().model.providers.find(x => x.id === providerId);
    if (!p) throw new Error('bilinmeyen sağlayıcı');
    return { models: await llm.listModels(p, await settings.getSecret(p.id)) };
  });
  handle('settings:audit', () => agent.audit.read(300));
  handle('settings:pick-file', async (_, kind) => {
    const filters = kind === 'sound' ? [{ name: 'Ses', extensions: ['wav', 'mp3', 'ogg', 'oga', 'flac'] }] : [];
    const r = await dialog.showOpenDialog(win.settingsWin, { properties: ['openFile'], filters });
    return r.canceled ? null : r.filePaths[0];
  });
  handle('settings:pick-folder', async () => {
    const r = await dialog.showOpenDialog(win.settingsWin, { properties: ['openDirectory'] });
    return r.canceled ? null : r.filePaths[0];
  });
  handle('settings:desktop', (_, what, on) => {
    const name = settings.get().general.name;
    if (what === 'autostart') { desktop.setAutostart(!!on, name); settings.set({ general: { autostart: !!on } }); }
    if (what === 'menu') { if (on) desktop.installMenuEntry(name); else desktop.removeMenuEntry(); }
    return { autostart: desktop.hasAutostart(), menu: desktop.hasMenuEntry() };
  });
  handle('settings:open-data', () => shell.openPath(settings.dir));
  handle('settings:whisper', () => voice.sttUrl(settings));
  handle('settings:test-sound', (_, name) => petSend({ type: 'sound', name: String(name), force: true }));
  handle('settings:reset-position', () => {
    const wa = screen.getPrimaryDisplay().workArea; const { w, h } = win.petSize();
    win.setPetPos(wa.x + wa.width - w - 80, wa.y + wa.height - h); win.savePetPos();
  });

  handle('banner:click', () => { win.hideBanner(); win.openChat(); });
  handle('banner:done', () => win.hideBanner());
}

// ---- lifecycle ------------------------------------------------------------------------------
app.on('second-instance', (_e, argv) => { if (win) { if (!argv.some(a => /^--(chat|settings|toggle|task)/.test(a))) win.openChat(); handleArgv(argv); } });
app.on('window-all-closed', (e) => e.preventDefault?.());
app.on('will-quit', () => { globalShortcut.unregisterAll(); settings?.flush(); });

app.whenReady().then(() => {
  protocolMod.handle();
  settings = new Settings().load();

  // Only the chat window may use the microphone; nothing else gets device permissions.
  session.defaultSession.setPermissionRequestHandler((wc, permission, cb, details) => {
    const ok = permission === 'media' && win?.kindOf(wc) === 'chat' && (details.mediaTypes || []).every(t => t === 'audio');
    cb(ok);
  });
  session.defaultSession.setPermissionCheckHandler((wc, permission) => permission === 'media' && win?.kindOf(wc) === 'chat');

  protocolMod.addMount('data-icons/', path.join(settings.dir, 'icons'));
  win = new Windows({ settings, onPetReady: () => {
    handleArgv(process.argv);
    if (!iconFile('tray-22.png')) setTimeout(() => petSend({ type: 'make-icon' }), 2500);
  } });
  win.iconPath = iconFile('icon-256.png');
  agent = new Agent({ settings, hooks: { notify: (t, b) => { systemNotify(t, b, () => win.openChat()); petSend({ type: 'say', text: t }); }, setTimer, pandaAction } });
  agent.on('event', onAgentEvent);

  registerIpc();
  win.createPet();
  createTray();
  registerShortcut();

  settings.on('change', (data, before) => {
    win.broadcast('settings:changed', settings.publicView());
    refreshTray();
    if (data.general.scale !== before.general.scale) win.resizePet();
    if (data.general.alwaysOnTop !== before.general.alwaysOnTop) win.pet?.setAlwaysOnTop(data.general.alwaysOnTop);
    if (data.general.shortcutChat !== before.general.shortcutChat) registerShortcut();
  });
});

if (process.env.POFUDUK_DEBUG) {
  app.on('web-contents-created', (_e, wc) => {
    wc.on('console-message', (e) => console.log(`[renderer ${wc.getURL().split('/ui/')[1] || ''}]`, e.level, e.message));
  });
}

module.exports = {};
