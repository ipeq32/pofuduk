// Pofuduk — main process entry.
const fs = require('fs');
const path = require('path');
const { app, ipcMain, Tray, Notification, nativeImage, globalShortcut, dialog, shell, session, screen } = require('electron');

const PLATFORM = require('./platform');

// ---- GPU choice must happen before Chromium starts its GPU process ----------------
// The pet is tiny, so the integrated GPU (Mesa) is the cheapest and avoids waking the dGPU.
app.setName('pofuduk');
const APP_ID = 'io.pofuduk.app';   // same as build.appId in package.json
if (process.env.POFUDUK_PROFILE) app.setPath('userData', process.env.POFUDUK_PROFILE); // isolated test profiles
// --smoke: start with a throwaway profile, check that the panda renders, print the result, exit.
// Used by the release builds to check each platform's package before it is published.
const SMOKE = process.argv.includes('--smoke');
(function chooseGpu() {
  let gpu = 'igpu';
  try { gpu = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'settings.json'), 'utf8')).appearance?.gpu || gpu; } catch {}
  if (process.env.POFUDUK_GPU) gpu = process.env.POFUDUK_GPU;
  // Build machines have no GPU, so the check draws in software. macOS runners are the exception:
  // they offer a virtual Metal GPU, and SwiftShader's Vulkan cannot start there.
  if (SMOKE && !PLATFORM.IS_MAC) gpu = 'software';
  if (gpu === 'software') {
    app.commandLine.appendSwitch('use-angle', 'swiftshader');
    app.commandLine.appendSwitch('enable-unsafe-swiftshader');
  }
  if (!PLATFORM.IS_LINUX) return;
  // Linux: the pet must run on X11 (XWayland under Wayland) to place itself freely, and the
  // GPU process reads the GL vendor at its own start-up, before this script runs. bin/pofuduk
  // and the installed launchers pass both; started another way, restart once with them set.
  const mesa = '/usr/share/glvnd/egl_vendor.d/50_mesa.json';
  const useMesa = gpu === 'igpu' && fs.existsSync(mesa);
  // WebGL renders on the iGPU off-screen; the tiny windows are composited in software, which
  // avoids presenting through a GPU that XWayland may not share (hybrid NVIDIA laptops/desktops).
  if (useMesa) app.commandLine.appendSwitch('disable-gpu-compositing');
  const needMesaEnv = useMesa && process.env.__EGL_VENDOR_LIBRARY_FILENAMES !== mesa;
  const onWayland = !!process.env.WAYLAND_DISPLAY || process.env.XDG_SESSION_TYPE === 'wayland';
  const needX11 = onWayland && !process.argv.some(a => /^--ozone-platform(=|$)/.test(a));
  // POFUDUK_REEXEC: when the restart below happened (ms). It only stops a second restart of that
  // same start-up; a copy started by something this one launched (the AppImage updater) must not
  // inherit it. Up to 0.1.4 it was "1" and was inherited: the updated copy then skipped the
  // restart, came up as a Wayland window without --ozone-platform=x11 (in the middle of the
  // screen, not on top, no window shape) and stayed like that. "1" and stale values count as unset.
  const reexecAt = Number(process.env.POFUDUK_REEXEC);
  const restarted = reexecAt > 1e12 && Math.abs(Date.now() - reexecAt) < 60_000;
  delete process.env.POFUDUK_REEXEC;
  if ((needMesaEnv || needX11) && !restarted) {
    const env = { ...process.env, POFUDUK_REEXEC: String(Date.now()) };
    if (useMesa) Object.assign(env, { __GLX_VENDOR_LIBRARY_NAME: 'mesa', __EGL_VENDOR_LIBRARY_FILENAMES: mesa });
    // an AppImage is mounted only while its first process lives: restart the AppImage itself
    const exe = process.env.APPIMAGE || process.execPath;
    const args = [...(needX11 ? ['--ozone-platform=x11'] : []), ...process.argv.slice(1)];
    require('child_process').spawn(exe, args, { env, stdio: 'inherit', detached: true }).unref();
    process.exit(0);
  }
  if (!app.commandLine.hasSwitch('ozone-platform')) app.commandLine.appendSwitch('ozone-platform', 'x11');
})();
if (SMOKE) {
  // Chromium writes a few files while it shuts down, after the check removed its folder:
  // sweep what earlier checks left behind
  const tmp = require('os').tmpdir();
  for (const d of fs.readdirSync(tmp)) if (d.startsWith('pofuduk-smoke-')) { try { const p = path.join(tmp, d); if (Date.now() - fs.statSync(p).mtimeMs > 60_000) fs.rmSync(p, { recursive: true, force: true }); } catch {} }
  app.setPath('userData', fs.mkdtempSync(path.join(tmp, 'pofuduk-smoke-')));
}
if (process.env.POFUDUK_DEBUG_PORT) app.commandLine.appendSwitch('remote-debugging-port', process.env.POFUDUK_DEBUG_PORT); // tests only
app.commandLine.appendSwitch('disable-features', 'HardwareMediaKeyHandling,MediaSessionService');
if (PLATFORM.IS_WIN) app.setAppUserModelId(APP_ID);   // Windows shows notifications only with an app id

const protocolMod = require('./protocol');
protocolMod.registerSchemes();

const { Settings } = require('./settings');
const { Windows } = require('./windows');
const { Agent } = require('./agent/agent');
const { Awareness } = require('./watch');
const llm = require('./llm');
const voice = require('./voice');
const desktop = require('./desktop');
const { Updater } = require('./updater');
const { UsageCount } = require('./usage');

if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }

const ICON_DIR = path.join(protocolMod.ROOT, 'assets', 'icons');
let settings, win, agent, tray, awareness, updater, usage;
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
// A newer version is waiting: one click downloads and installs it (or opens the release page
// where this copy cannot replace itself); the settings' Hakkında page shows the progress.
function updateItem() {
  const u = updater?.state;
  if (!u || !['available', 'downloading', 'installing'].includes(u.status)) return [];
  const label = u.status === 'available' ? `Güncelle: ${u.version}` : u.status === 'downloading' ? `İndiriliyor… %${u.percent || 0}` : 'Kuruluyor…';
  return [{ label, icon: 'download', disabled: u.status !== 'available', click: () => { updater.install(); win.openSettings(); win.settingsWin?.webContents.send('settings:tab', 'about'); } }];
}
// Both menus are Pofuduk's own pop-up (src/main/menu.js), not the OS menu.
function trayMenu() {
  const s = settings.get();
  return [
    { type: 'header', label: s.general.name, hint: agent?.isBusy() ? 'çalışıyor…' : 'hazır' },
    { label: 'Sohbeti aç', icon: 'chat', click: () => win.openChat() },
    { label: win?.pet?.isVisible() ? 'Pandayı gizle' : 'Pandayı göster', icon: win?.pet?.isVisible() ? 'hide' : 'show', click: () => togglePet() },
    { type: 'separator' },
    { label: 'Sesler', icon: 'sound', checked: !!s.sounds.enabled, click: (on) => settings.set({ sounds: { enabled: on } }) },
    { label: 'Ekranda dolaşsın', icon: 'wander', checked: !!s.behavior.wander, click: (on) => settings.set({ behavior: { wander: on } }) },
    { type: 'separator' },
    ...(agent?.isBusy() ? [{ label: 'Görevi durdur', icon: 'stop', click: () => agent.stop() }] : []),
    ...updateItem(),
    { label: 'Ayarlar', icon: 'gear', click: () => win.openSettings() },
    { label: 'Çıkış', icon: 'quit', danger: true, click: () => app.quit() },
  ];
}
function refreshTray() { if (tray) tray.setToolTip(`${settings.get().general.name}${agent?.isBusy() ? ' — çalışıyor' : ''}`); }
/** Next to the tray icon when the system says where it is (Windows, macOS). Linux doesn't:
 *  there the pointer is used if it is on the panel, else the tray end of the panel (the
 *  pointer position can be stale when the panel belongs to a Wayland compositor). */
async function showTrayMenu(bounds) {
  let b = bounds && bounds.width > 0 ? bounds : null;
  if (!b) {
    // Linux trays don't say where the icon is. Where the click was: KWin knows (on Wayland an
    // X11 app's own idea of the pointer is stale while it is over the panel); else ask X.
    const k = PLATFORM.IS_LINUX ? await Promise.race([win.desk.cursor(win.pet?.getBounds()).catch(() => null), new Promise(r => setTimeout(() => r(null), 400))]) : null;
    const p = k ? { x: Math.round(k.x), y: Math.round(k.y) } : screen.getCursorScreenPoint();
    if (process.env.POFUDUK_DEBUG) console.log('[tray] pointer', p, k ? 'from KWin' : 'from X', 'X says', screen.getCursorScreenPoint());
    placeTrayMenu(p); return;
  }
  win.menu.show(trayMenu, { x: b.x, y: b.y + b.height, anchor: b });
}
// p: where the tray icon was clicked
function placeTrayMenu(p) {
  const d = screen.getDisplayNearestPoint(p), wa = d.workArea, db = d.bounds;
  const right = wa.x + wa.width, bottom = wa.y + wa.height;
  // on a panel: right over (or beside) the icon that was clicked, centred on it
  if (p.y >= bottom) return win.menu.show(trayMenu, { x: p.x, y: bottom, center: 'x', anchor: { x: p.x, y: bottom, width: 0, height: 0 } });
  if (p.y < wa.y) return win.menu.show(trayMenu, { x: p.x, y: wa.y, center: 'x' });
  if (p.x < wa.x) return win.menu.show(trayMenu, { x: wa.x, y: p.y, center: 'y' });
  if (p.x >= right) return win.menu.show(trayMenu, { x: right, y: p.y, center: 'y', anchor: { x: right, y: p.y, width: 0, height: 0 } });
  // not on a panel: at the end of the panel where trays usually are
  let b;
  if (wa.y > db.y) b = { x: right - 8, y: db.y, width: 0, height: wa.y - db.y };                 // panel on top
  else if (wa.x > db.x) b = { x: db.x, y: bottom - 8, width: wa.x - db.x, height: 0 };          // on the left
  else if (right < db.x + db.width) b = { x: right, y: bottom - 8, width: 0, height: 0 };        // on the right
  else b = { x: right - 8, y: bottom, width: 0, height: 0 };                                      // bottom (or none)
  win.menu.show(trayMenu, { x: b.x, y: b.y + b.height, anchor: b });
}
function createTray() {
  const f = iconFile('tray-22.png') || iconFile('icon-64.png');
  if (!f) return;
  tray = new Tray(nativeImage.createFromPath(f));
  const debug = (ev) => { if (process.env.POFUDUK_DEBUG) console.log('[tray]', ev); };
  if (PLATFORM.IS_LINUX) {
    // the tray protocol on Linux reports clicks but not where the icon is: a click opens the
    // menu at the pointer (its first item opens the chat)
    tray.on('click', (_e, b) => { debug('click'); showTrayMenu(b); });
    tray.on('right-click', (_e, b) => { debug('right-click'); showTrayMenu(b); });
  } else {
    tray.on('click', (_e, b) => { debug('click'); if (PLATFORM.IS_MAC) showTrayMenu(b); else win.toggleChat(); });
    tray.on('right-click', (_e, b) => { debug('right-click'); showTrayMenu(b); });
  }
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
  return [
    { label: 'Sohbet et', icon: 'chat', click: () => win.openChat() },
    { label: 'Oyna', icon: 'play', sub: [
      { label: 'Dans et', icon: 'dance', click: () => pandaAction('dance') },
      { label: 'El salla', icon: 'wave', click: () => pandaAction('wave') },
      { label: 'Zıpla', icon: 'jump', click: () => pandaAction('jump') },
      { label: 'Bambu ye', icon: 'bamboo', click: () => pandaAction('eat') },
      { label: 'Bambu çayı iç', icon: 'tea', click: () => pandaAction('tea') },
      { label: 'Kendi etrafında dön', icon: 'spin', click: () => pandaAction('spin') },
      { label: 'Yürüyüşe çık', icon: 'walk', click: () => pandaAction('walk') },
      { label: 'Bir kenara otur', icon: 'sit', click: () => pandaAction('sit') },
      { label: 'Uyu', icon: 'sleep', click: () => pandaAction('sleep') },
      { label: 'Uyan', icon: 'sun', click: () => pandaAction('wake') },
      ...(s.behavior.games !== false ? [
        { type: 'separator' },
        { label: 'Oyun: Top sektirme', icon: 'ball', click: () => pandaAction('game:ball') },
        { label: 'Oyun: Kuş avı', icon: 'bird', click: () => pandaAction('game:birds') },
        { label: 'Oyun: Ce-ee', icon: 'peek', click: () => pandaAction('game:peek') },
      ] : []),
    ] },
    { type: 'separator' },
    { label: 'Ekranda dolaşsın', icon: 'wander', checked: !!s.behavior.wander, click: (on) => settings.set({ behavior: { wander: on } }) },
    { label: 'Yerçekimi', icon: 'gravity', checked: !!s.behavior.gravity, click: (on) => settings.set({ behavior: { gravity: on } }) },
    { label: 'Sesler', icon: 'sound', checked: !!s.sounds.enabled, click: (on) => settings.set({ sounds: { enabled: on } }) },
    { label: 'Bir süre gizle', icon: 'clock', sub: [
      { label: '15 dakika', icon: 'clock', click: () => hideFor(15) },
      { label: '1 saat', icon: 'clock', click: () => hideFor(60) },
      { label: 'Ben açana kadar', hint: 'tepsi simgesinden', icon: 'hide', click: () => hideFor(0) },
    ] },
    { type: 'separator' },
    ...(agent.isBusy() ? [{ label: 'Görevi durdur', icon: 'stop', click: () => agent.stop() }, { type: 'separator' }] : []),
    ...updateItem(),
    { label: 'Ayarlar', icon: 'gear', click: () => win.openSettings() },
    { label: 'Çıkış', icon: 'quit', danger: true, click: () => app.quit() },
  ];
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
  pet: new Set(['app:state', 'pet:drag-start', 'pet:drag-move', 'pet:drag-end', 'pet:walk', 'pet:stop-walk', 'pet:visit', 'pet:hop-down', 'pet:menu', 'pet:open-chat', 'pet:shape', 'pet:input', 'pet:debug-shapes', 'pet:debug-tray-at', 'pet:hit', 'voice:speak', 'sound:custom', 'pet:icon']),
  chat: new Set(['app:state', 'win:close', 'win:minimize', 'setup:claude', 'chat:send', 'chat:stop', 'chat:new', 'chat:transcript', 'chat:approve', 'chat:set-active', 'chat:pin', 'voice:transcribe', 'voice:speak', 'open:settings', 'pet:action', 'chat:open-link', 'settings:models']),
  settings: new Set(['app:state', 'win:close', 'win:minimize', 'setup:claude', 'update:check', 'update:install', 'settings:set', 'settings:set-secret', 'settings:models', 'settings:cli-status', 'settings:audit', 'settings:pick-file', 'settings:pick-folder', 'settings:desktop', 'settings:open-data', 'settings:whisper', 'settings:test-sound', 'pet:action', 'settings:reset-position', 'awareness:status', 'awareness:test']),
  banner: new Set(['banner:click', 'banner:done', 'banner:hit', 'banner:input']),
  menu: new Set(['menu:model', 'menu:pick', 'menu:size', 'menu:close']),
};

function handle(channel, fn) {
  ipcMain.handle(channel, async (e, ...args) => {
    const kind = win.kindOf(e.sender);
    if (!kind || !e.senderFrame?.url.startsWith('app://pofuduk/') || !ACCESS[kind].has(channel)) throw new Error('not allowed');
    try { const r = await fn({ kind, sender: e.sender }, ...args); try { return structuredClone(r); } catch { return undefined; } }
    catch (err) { return { error: err.userFacing ? err.message : `Hata: ${err.message}` }; }
  });
}

// Tests from a checkout can render the pages as another platform would (POFUDUK_FAKE_PLATFORM).
const UI_PLATFORM = (!app.isPackaged && process.env.POFUDUK_FAKE_PLATFORM) || process.platform;
function appState(kind) {
  const P = UI_PLATFORM, d = desktop.status();
  if (P !== process.platform) {
    Object.assign(d, { platform: P, canMenu: P === 'linux' ? d.canMenu : P === 'win32', autostartWhere: P === 'linux' ? d.autostartWhere : null,
      menuWhere: P === 'linux' ? d.menuWhere : P === 'win32' ? 'Başlat menüsü' : null,
      menuNote: P === 'darwin' ? 'macOS’ta uygulamalar Uygulamalar klasöründen açılır; Pofuduk’u .dmg’den oraya sürüklemen yeterli.' : '' });
  }
  return {
    kind, settings: settings.publicView(), busy: agent.isBusy(), tasks: agent.tasks.slice(-20),
    approvals: agent.pendingApprovals(), whisper: voice.sttUrlCached(settings),
    desktop: d, platform: P, version: app.getVersion(), update: updater?.state || null,
    // every feature works on every system; where the means differ, the *Kind says how
    caps: {
      aiUsage: true, temp: true, updates: true, whisperAuto: true, procfs: P === 'linux',
      tempKind: P === 'darwin' ? 'throttle' : 'celsius',                       // macOS: slowed for heat, no °C without root
      updatesKind: { linux: 'kernel', win32: 'windows-update', darwin: 'macos-updates' }[P] || 'kernel',
      // where other windows are: kwin | win32 | darwin | fixture; null on desktops that do not tell
      desk: win?.desk.kind() ?? null,
    },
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
  handle('pet:visit', (_, explicit) => win.visitWindow(explicit === true));
  handle('pet:hop-down', () => win.hopDown());
  handle('pet:menu', (_, at) => {
    const p = at && Number.isFinite(at.x) && Number.isFinite(at.y) ? { x: at.x, y: at.y } : screen.getCursorScreenPoint();
    win.menu.show(petMenu, { x: p.x + 2, y: p.y + 2, anchor: { x: p.x, y: p.y, width: 0, height: 0 } });
  });
  handle('menu:model', () => win.menu.model());
  handle('menu:pick', (_, id) => win.menu.pick(String(id)));
  handle('menu:size', (_, sz) => win.menu.size({ w: num(sz?.w) || 240, h: num(sz?.h) || 120 }));
  handle('menu:close', () => win.menu.close());
  handle('pet:open-chat', () => win.openChat());
  // Linux/X11: the window's shape decides where clicks land. Windows and macOS: the window
  // ignores the mouse (moves are still forwarded) except while the pointer is over the panda.
  handle('pet:hit', (_, inside) => { if (process.env.POFUDUK_DEBUG) console.log('[pet:hit]', inside === true); win.setPetInteractive(inside === true); });
  handle('pet:shape', (_, rects) => {
    if (!PLATFORM.IS_LINUX || !Array.isArray(rects) || rects.length > 8) return;
    const [w, h] = win.pet.getSize();
    const clean = rects.map(r => ({ x: Math.max(0, Math.round(num(r.x))), y: Math.max(0, Math.round(num(r.y))), width: Math.round(num(r.width)), height: Math.round(num(r.height)) }))
      .filter(r => r.width > 0 && r.height > 0).map(r => ({ ...r, width: Math.min(r.width, w - r.x), height: Math.min(r.height, h - r.y) }));
    const L = win.layout();
    win.pet.setShape(clean.length ? clean : [{ x: L.px, y: L.pt, width: L.bw, height: L.bh }]);
  });
  handle('pet:input', (_, m) => win.setPetInput(m));
  if (process.env.POFUDUK_DEBUG) handle('pet:debug-shapes', () => win.petShapes());
  if (process.env.POFUDUK_DEBUG) handle('pet:debug-tray-at', (_, p) => placeTrayMenu({ x: num(p?.x), y: num(p?.y) }));
  handle('pet:action', (_, action) => pandaAction(String(action)));
  handle('pet:icon', (_, dataUrl) => saveGeneratedIcon(dataUrl));
  handle('awareness:status', () => awareness.status());
  handle('awareness:test', (_, what) => awareness.test(what === 'usage' ? 'usage' : 'chatter'));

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
  // Claude Code for someone who uses Claude only in the desktop app or on claude.ai: 'open' starts
  // a terminal that installs it if missing and signs in; anything else says what it would run
  handle('setup:claude', async (_, action) => {
    const setup = require('./claude-setup');
    const { active, providers } = settings.get().model;
    const card = providers.find(p => p.id === active && p.type === 'claude-code') || providers.find(p => p.type === 'claude-code');
    const found = require('./llm/cli').claudeProgram(card);
    const info = { installed: !!found, command: setup.shownCommand(found) };
    return action === 'open' ? { ...info, opened: await setup.open(found) } : info;
  });
  handle('settings:cli-status', async (_, providerId) => {
    const p = settings.get().model.providers.find(x => x.id === providerId);
    if (!p) throw new Error('bilinmeyen sağlayıcı');
    return require('./llm/cli').status(p);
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
    if (what === 'autostart') { desktop.setAutostart(!!on, name, settings.dir); if (!desktop.status().store) settings.set({ general: { autostart: !!on } }); }
    if (what === 'menu' && desktop.status().canMenu) { if (on) desktop.installMenuEntry(name, settings.dir); else desktop.removeMenuEntry(); }
    return desktop.status();
  });
  handle('settings:open-data', () => shell.openPath(settings.dir));
  handle('settings:whisper', () => voice.sttUrl(settings));
  handle('settings:test-sound', (_, name) => petSend({ type: 'sound', name: String(name), force: true }));
  handle('settings:reset-position', () => {
    win.stopWalk(); win.stopFall(); win.stopLeap(); win.leaveSeat();
    win.setPetPos(...win.homePos()); win.savePetPos();
  });

  handle('banner:click', () => { win.hideBanner(); win.openChat(); });
  handle('banner:done', () => win.hideBanner());
  handle('update:check', () => updater.check(true));
  handle('update:install', () => updater.install());
  handle('banner:hit', (_, over) => win.setBannerInteractive(over === true));
  handle('banner:input', (_, m) => win.setBannerInput(m));
}

// ---- lifecycle ------------------------------------------------------------------------------
app.on('second-instance', (_e, argv) => { if (win) { if (!argv.some(a => /^--(chat|settings|toggle|task)/.test(a))) win.openChat(); handleArgv(argv); } });
app.on('window-all-closed', (e) => e.preventDefault?.());
app.on('activate', () => { if (win?.pet) win.openChat(); });   // macOS: Dock icon clicked
app.on('will-quit', () => { globalShortcut.unregisterAll(); agent?.stop(); awareness?.stop(); settings?.flush(); win?.desk.close(); });

function ollamaAnswers() {
  return fetch('http://127.0.0.1:11434/api/tags', { signal: AbortSignal.timeout(800) }).then(r => r.ok, () => false);
}

app.whenReady().then(() => {
  protocolMod.handle();
  settings = new Settings().load();
  // first start on this computer: think with a subscription the user is already signed in to
  // (Claude Code, then Codex, then Gemini CLI) rather than Ollama, which may well not be installed
  if (settings.firstRun) {
    const have = require('./llm/cli').installed();
    const pick = ['claude-code', 'codex', 'gemini'].find(id => have[id]);
    if (pick) settings.set({ model: { active: pick } });
    // none of them, and no Ollama answering: start with Claude Code anyway, so the first message
    // explains how to install it and sign in (a button in the chat does both) instead of an
    // Ollama connection error
    else ollamaAnswers().then((up) => { if (!up && settings.get().model.active === 'ollama') settings.set({ model: { active: 'claude-code' } }); });
  }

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
  win.desk.probe().catch(() => {});        // does this desktop say where windows are? (one quick look)
  if (SMOKE) smokeCheck();
  awareness = new Awareness({ settings, dir: settings.dir, petSend, systemNotify, isPetVisible: () => !!win.pet?.isVisible(), openChat: () => win.openChat() });
  agent = new Agent({ settings, hooks: { notify: (t, b) => { systemNotify(t, b, () => win.openChat()); petSend({ type: 'say', text: t }); }, setTimer, pandaAction, awareness } });
  agent.on('event', onAgentEvent);

  updater = new Updater({
    settings, say: (text) => petSend({ type: 'say', text }),
    onChange: (state) => { win.broadcast('update:state', state); refreshTray(); },
  });
  usage = new UsageCount({ settings });
  registerIpc();
  win.createPet();
  createTray();
  registerShortcut();
  if (!SMOKE) awareness.apply(settings.get());
  if (!SMOKE) updater.start();
  if (!SMOKE) usage.start();
  if (!SMOKE) desktop.refreshEntries(settings.get().general.name, settings.dir);

  settings.on('change', (data, before) => {
    win.broadcast('settings:changed', settings.publicView());
    refreshTray();
    if (data.general.scale !== before.general.scale) win.resizePet();
    if (data.general.alwaysOnTop !== before.general.alwaysOnTop) win.setPetOnTop(data.general.alwaysOnTop);
    if (data.general.shortcutChat !== before.general.shortcutChat) registerShortcut();
    if (JSON.stringify(data.awareness) !== JSON.stringify(before.awareness)) awareness.apply(data);
    if (!SMOKE && data.updates?.check !== before.updates?.check) updater.start();
    if (!SMOKE && data.usage?.count !== before.usage?.count) usage.start();
  });
});

// ---- --smoke -------------------------------------------------------------------------------
// Checks the parts that differ per platform and package: the pet loads its 3D model from the
// packaged files and draws; the settings and chat pages load with their font; a command runs
// through the platform's shell; the system figures (process list included) can be read; no
// app:// file is missing. Prints one JSON line, exits 0 (all fine) or 1.
function smokeCheck() {
  const t0 = Date.now(); let done = false;
  const finish = (ok, info) => {
    if (done) return; done = true;
    console.log(JSON.stringify({ smoke: ok ? 'ok' : 'fail', platform: process.platform, arch: process.arch, electron: process.versions.electron, ms: Date.now() - t0, ...info }));
    try { fs.rmSync(app.getPath('userData'), { recursive: true, force: true }); } catch {}
    app.exit(ok ? 0 : 1);
  };
  const wait = (ms) => new Promise(r => setTimeout(r, ms));
  const until = async (fn, ms) => { const end = Date.now() + ms; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await wait(400); } return null; };
  const page = (getWin, sel) => until(async () => {
    const w = getWin(); if (!w || w.webContents.isLoading()) return null;
    return w.webContents.executeJavaScript(`(async () => { if (!document.querySelector(${JSON.stringify(sel)})) return null; await document.fonts.ready;
      return { fonts: [...new Set([...document.fonts].filter(f => f.status === 'loaded').map(f => f.family.replace(/["']/g, '')))],
        bg: getComputedStyle(document.body).backgroundColor }; })()`);
  }, 20000);
  setTimeout(() => finish(false, { reason: 'timeout' }), 90000);
  (async () => {
    await wait(1500);
    const pet = await until(async () => {
      const r = await win?.pet?.webContents.executeJavaScript(`(() => { const p = window.__pofuduk; const c = document.querySelector('canvas');
        return { frames: p ? p.frames() : 0, model: p ? p.source : null, webgl: !!(c && (c.getContext('webgl2') || c.getContext('webgl'))),
          bg: [document.documentElement, document.body].map(e => getComputedStyle(e).backgroundColor) }; })()`);
      return r && r.frames >= 3 && r.webgl ? r : null;
    }, 45000);
    if (!pet) return finish(false, { reason: 'the pet did not draw', misses: protocolMod.misses });
    // the panda can be put at the top of the screen: macOS once kept its window below the menu bar
    const d = screen.getPrimaryDisplay(); win.setPetPos(d.workArea.x + 200, d.bounds.y - 40);
    const reach = { y: win.pet.getPosition()[1], workTop: d.workArea.y };
    win.openSettings(); win.openChat({ focus: false });
    const settingsPage = await page(() => win.settingsWin, '#page .card');
    const chatPage = await page(() => win.chat, '#chips .chip');
    // where the window's own buttons are: on macOS on the left, close first, clear of the avatar
    // (chat) or above the sidebar's brand (settings); elsewhere close stays at the right end
    const controls = (w) => w?.webContents.executeJavaScript(`(() => { const r = s => { const e = document.querySelector(s); if (!e) return null;
      const b = e.getBoundingClientRect(); return b.width ? { l: Math.round(b.left), r: Math.round(b.right), t: Math.round(b.top), b: Math.round(b.bottom) } : null; };
      return { w: innerWidth, close: r('#closeBtn'), min: r('#minBtn'), anchor: r('.titlebar .avatar') || r('.brand') }; })()`).catch(() => null);
    const ctl = { settings: await controls(win.settingsWin), chat: await controls(win.chat) };
    const placed = (c) => !!c?.close && (process.platform === 'darwin'
      ? !!c.min && !!c.anchor && c.close.l < c.min.l && c.min.r < 90 && (c.min.r <= c.anchor.l || c.min.b <= c.anchor.t)
      : c.close.r > c.w - 90);
    const sh = await require('./agent/tools').runShell('echo pofuduk-ok', require('os').homedir(), 30);
    const top = await awareness.system.top();
    const checks = {
      model: pet.model === 'glb',
      settings: !!settingsPage?.fonts.includes('Nunito'),
      chat: !!chatPage?.fonts.includes('Nunito'),
      shell: sh.code === 0 && sh.stdout.includes('pofuduk-ok'),
      system: /En çok bellek: \S/.test(top),
      files: protocolMod.misses.length === 0,
      // the panda's window is see-through on every system; on Windows chat and settings are
      // opaque windows whose page fills them (a shared rule once painted the panda's window too)
      transparent: pet.bg.every(c => c === 'rgba(0, 0, 0, 0)'),
      opaque: !PLATFORM.IS_WIN || [settingsPage?.bg, chatPage?.bg].every(c => c && c !== 'rgba(0, 0, 0, 0)'),
      controls: placed(ctl.settings) && placed(ctl.chat),
      top: reach.y < reach.workTop,
    };
    // the Microsoft Store build: run inside its package, and the in-app updater stays off
    const store = { windowsStore: !!process.windowsStore, update: updater?.kind };
    finish(Object.values(checks).every(Boolean), { checks, store, pet, reach, frames: { settings: settingsPage?.bg, chat: chatPage?.bg }, controls: ctl, shell: { code: sh.code, out: sh.stdout.trim().slice(0, 60), err: sh.stderr.trim().slice(0, 200) }, top: top.split('\n').slice(0, 4), misses: protocolMod.misses });
  })().catch(e => finish(false, { reason: e.message }));
}

if (process.env.POFUDUK_DEBUG) {
  app.on('web-contents-created', (_e, wc) => {
    wc.on('console-message', (e) => console.log(`[renderer ${wc.getURL().split('/ui/')[1] || ''}]`, e.level, e.message));
  });
}

module.exports = {};
