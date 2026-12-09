// Opt-in desktop integration: autostart entry and application-menu launcher.
// Nothing here runs unless the user turns it on in Settings.
const fs = require('fs');
const path = require('path');
const os = require('os');
const { ROOT } = require('./protocol');

const LAUNCHER = path.join(ROOT, 'bin', 'pofuduk');
const ICON = path.join(ROOT, 'assets', 'icons', 'icon-256.png');
const AUTOSTART = path.join(os.homedir(), '.config', 'autostart', 'pofuduk.desktop');
const MENU = path.join(os.homedir(), '.local', 'share', 'applications', 'pofuduk.desktop');

function entry(name, extra = '') {
  return [
    '[Desktop Entry]', 'Type=Application', `Name=${name}`, 'Comment=Masaüstünde yaşayan sevimli panda asistan',
    `Exec="${LAUNCHER}" %U`, `Icon=${ICON}`, 'Terminal=false', 'Categories=Utility;', 'StartupWMClass=pofuduk',
    'Actions=chat;settings;', extra,
    '', '[Desktop Action chat]', 'Name=Sohbeti aç', `Exec="${LAUNCHER}" --chat`,
    '', '[Desktop Action settings]', 'Name=Ayarlar', `Exec="${LAUNCHER}" --settings`, '',
  ].filter(l => l !== undefined).join('\n');
}

function write(file, content) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, content); }

module.exports = {
  setAutostart(on, name) { if (on) write(AUTOSTART, entry(name, 'X-GNOME-Autostart-enabled=true')); else fs.rmSync(AUTOSTART, { force: true }); },
  hasAutostart() { return fs.existsSync(AUTOSTART); },
  installMenuEntry(name) { write(MENU, entry(name)); return MENU; },
  removeMenuEntry() { fs.rmSync(MENU, { force: true }); },
  hasMenuEntry() { return fs.existsSync(MENU); },
  LAUNCHER,
};
