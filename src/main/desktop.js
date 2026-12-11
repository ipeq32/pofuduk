// Opt-in desktop integration: start at login, and an application-menu launcher. Nothing here
// runs unless the user turns it on in Settings.
//   Linux:   XDG .desktop files in the home (autostart and the application menu).
//   Windows: the login item (app.setLoginItemSettings) and a Start menu shortcut (.lnk); the
//            NSIS installer already makes the shortcut, so the switch is offered for a copy run
//            from a folder or a checkout.
//   macOS:   the login item; apps are started from the Applications folder, which the .dmg
//            install puts it in, so there is no menu entry to make.
const { app, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { ROOT } = require('./protocol');
const { IS_LINUX, IS_WIN, IS_MAC } = require('./platform');

const XDG_CONFIG = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
const XDG_DATA = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
const AUTOSTART = path.join(XDG_CONFIG, 'autostart', 'pofuduk.desktop');
const MENU = path.join(XDG_DATA, 'applications', 'pofuduk.desktop');
const ICON_SRC = path.join(ROOT, 'assets', 'icons', 'icon-256.png');
const WIN_PROGRAMS = path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'Microsoft', 'Windows', 'Start Menu', 'Programs');
const WIN_LNK = path.join(WIN_PROGRAMS, 'Pofuduk.lnk');

/** What starts Pofuduk: the dev launcher from a checkout, the AppImage file, or the installed binary. */
function launcher() {
  if (!app.isPackaged) return { exec: path.join(ROOT, 'bin', 'pofuduk'), args: [] };
  return { exec: process.env.APPIMAGE || process.execPath, args: ['--ozone-platform=x11'] };
}
// Installed from a .deb/.rpm/pacman package, the system already has a menu entry.
function systemPackaged() { return app.isPackaged && !process.env.APPIMAGE; }

/** The icon must outlive the app's own files (an AppImage is mounted somewhere new each run). */
function iconPath(dataDir) {
  if (!app.isPackaged) return ICON_SRC;
  const dst = path.join(dataDir, 'icons', 'app-icon-256.png');
  try { fs.mkdirSync(path.dirname(dst), { recursive: true }); fs.writeFileSync(dst, fs.readFileSync(ICON_SRC)); return dst; } catch { return ICON_SRC; }
}

function quote(s) { return /[\s"'\\$`]/.test(s) ? `"${s.replace(/(["\\$`])/g, '\\$1')}"` : s; }
function entry(name, dataDir, extra = '') {
  const { exec, args } = launcher();
  const cmd = (more) => [quote(exec), ...args, ...more].join(' ');
  return [
    '[Desktop Entry]', 'Type=Application', `Name=${name}`, 'Comment=Masaüstünde yaşayan sevimli panda asistan',
    `Exec=${cmd(['%U'])}`, `Icon=${iconPath(dataDir)}`, 'Terminal=false', 'Categories=Utility;', 'StartupWMClass=pofuduk',
    'Actions=chat;settings;', extra,
    '', '[Desktop Action chat]', 'Name=Sohbeti aç', `Exec=${cmd(['--chat'])}`,
    '', '[Desktop Action settings]', 'Name=Ayarlar', `Exec=${cmd(['--settings'])}`, '',
  ].filter(l => l !== undefined).join('\n');
}

function write(file, content) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, content); }

// ---- Windows ----------------------------------------------------------------------------------
/** Installed with the NSIS installer: its uninstaller sits next to the exe. */
function nsisInstalled() {
  if (!app.isPackaged) return false;
  try { return fs.readdirSync(path.dirname(process.execPath)).some(n => /^Uninstall .*\.exe$/i.test(n)); } catch { return false; }
}
/** An .ico for the shortcut of a checkout (an ICO may hold a PNG as it is, Vista and later). */
function winIcon(dataDir) {
  if (app.isPackaged) return process.execPath;
  const dst = path.join(dataDir, 'icons', 'app.ico');
  try {
    const png = fs.readFileSync(ICON_SRC), head = Buffer.alloc(22);
    head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(1, 4);          // ICONDIR: icon, 1 image
    head.writeUInt8(0, 6); head.writeUInt8(0, 7); head.writeUInt16LE(1, 10); head.writeUInt16LE(32, 12);   // 256×256, 32 bit
    head.writeUInt32LE(png.length, 14); head.writeUInt32LE(22, 18);
    fs.mkdirSync(path.dirname(dst), { recursive: true }); fs.writeFileSync(dst, Buffer.concat([head, png]));
    return dst;
  } catch { return process.execPath; }
}
/** What a Windows shortcut or login item starts: the app's exe, or Electron with the checkout. */
function winTarget() { return app.isPackaged ? { path: process.execPath, args: [] } : { path: process.execPath, args: [ROOT] }; }
const winArgs = (args) => args.map(a => (/\s/.test(a) ? `"${a}"` : a)).join(' ');

function loginOpts() {
  if (IS_WIN) { const t = winTarget(); return { path: t.path, args: t.args }; }
  return {};
}
function hasAutostart() {
  if (IS_LINUX) return fs.existsSync(AUTOSTART);
  try { return !!app.getLoginItemSettings(loginOpts()).openAtLogin; } catch { return false; }
}
function canMenu() { return IS_LINUX ? !systemPackaged() : IS_WIN ? !nsisInstalled() : false; }
function menuNote() {
  if (IS_MAC) return 'macOS’ta uygulamalar Uygulamalar klasöründen açılır; Pofuduk’u .dmg’den oraya sürüklemen yeterli.';
  if (IS_WIN && nsisInstalled()) return 'Kurulum programı Başlat menüsüne zaten ekledi.';
  if (IS_LINUX && systemPackaged()) return 'Paket kurulurken uygulama menüsüne zaten eklendi.';
  return '';
}

module.exports = {
  /** An AppImage gets a new file name with each version (the updater keeps the version in it),
   *  and a user may move it: entries made by an older or moved copy are pointed at this one. */
  refreshEntries(name, dataDir) {
    if (!IS_LINUX || !app.isPackaged || !process.env.APPIMAGE) return;
    const exec = quote(process.env.APPIMAGE);
    for (const [file, extra] of [[MENU, ''], [AUTOSTART, 'X-GNOME-Autostart-enabled=true']]) {
      try {
        const old = fs.readFileSync(file, 'utf8');
        if (!/^Exec=.*pofuduk|^StartupWMClass=pofuduk/mi.test(old)) continue;     // someone else's entry
        if (old.split('\n').some(l => l.startsWith(`Exec=${exec} `))) continue;
        write(file, entry(name, dataDir, extra));
      } catch {}
    }
  },
  setAutostart(on, name, dataDir) {
    if (IS_LINUX) { if (on) write(AUTOSTART, entry(name, dataDir, 'X-GNOME-Autostart-enabled=true')); else fs.rmSync(AUTOSTART, { force: true }); return; }
    // started at login: no chat window, just the panda (and on macOS, without stealing focus).
    // Windows from a checkout: Electron itself, told where the app is.
    app.setLoginItemSettings({ openAtLogin: !!on, openAsHidden: true, args: [], ...loginOpts() });
  },
  hasAutostart,
  installMenuEntry(name, dataDir) {
    if (IS_LINUX) { write(MENU, entry(name, dataDir)); return MENU; }
    if (IS_WIN) {
      const t = winTarget();
      fs.mkdirSync(WIN_PROGRAMS, { recursive: true });
      const ok = shell.writeShortcutLink(WIN_LNK, fs.existsSync(WIN_LNK) ? 'replace' : 'create', {
        target: t.path, args: winArgs(t.args), cwd: path.dirname(t.path), description: 'Masaüstünde yaşayan sevimli panda asistan',
        icon: winIcon(dataDir), iconIndex: 0, appUserModelId: 'io.pofuduk.app',
      });
      return ok ? WIN_LNK : null;
    }
    return null;
  },
  removeMenuEntry() { if (IS_LINUX) fs.rmSync(MENU, { force: true }); else if (IS_WIN && !nsisInstalled()) fs.rmSync(WIN_LNK, { force: true }); },
  hasMenuEntry() { return IS_LINUX ? fs.existsSync(MENU) : IS_WIN ? fs.existsSync(WIN_LNK) : false; },
  /** For Settings: current state and what this platform offers. */
  status() {
    return {
      autostart: hasAutostart(), menu: IS_LINUX ? fs.existsSync(MENU) : IS_WIN ? fs.existsSync(WIN_LNK) : false,
      canMenu: canMenu(), menuNote: menuNote(), platform: process.platform,
      autostartWhere: IS_LINUX ? AUTOSTART.replace(os.homedir(), '~') : null,
      menuWhere: IS_LINUX ? MENU.replace(os.homedir(), '~') : IS_WIN ? 'Başlat menüsü' : null,
    };
  },
  entry, launcher,
};
