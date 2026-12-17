// In-app updates from Pofuduk's GitHub releases.
//
// Every release carries electron-builder's latest.yml (Windows), latest-mac.yml and
// latest-linux.yml: the version and each file's size and sha512. The newest release's copy is
// read from releases/latest/download a minute after start and every six hours, unless the user
// turned checking off (Settings → Hakkında). No data about the user or the computer goes with
// that request (the anonymous usage count is separate: src/main/usage.js). A newer version is only announced; it is downloaded, checked
// against its sha512 and installed when the user says so, and Pofuduk starts again.
//   Windows (NSIS installer), Linux AppImage and .deb (the admin password through polkit):
//   electron-updater. macOS: the app is not signed by a developer, which the stock macOS updater
//   requires, so installMac swaps the app bundle itself.
//   A copy that cannot replace itself (a checkout, an .rpm, a .deb with no polkit, an app run
//   from the disk image) opens the release page instead.
//   The Microsoft Store build (process.windowsStore) is updated by the Store: nothing is checked.
const { app, shell, net } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { Readable } = require('stream');

const FEED = 'https://github.com/ipeq32/pofuduk/releases/latest/download';
const PAGE = 'https://github.com/ipeq32/pofuduk/releases/latest';
const FIRST_CHECK_MS = 60_000, EVERY_MS = 6 * 3600_000;

function onPath(cmd) {
  return (process.env.PATH || '').split(path.delimiter).some(d => { try { fs.accessSync(path.join(d, cmd), fs.constants.X_OK); return true; } catch { return false; } });
}

/** How this copy can update itself: nsis | appimage | deb | mac | store (the Microsoft Store
 *  does it) | manual (the page). */
function installKind() {
  if (!app.isPackaged) return 'manual';
  if (process.windowsStore) return 'store';
  if (process.platform === 'win32') {
    try { return fs.readdirSync(path.dirname(process.execPath)).some(n => /^Uninstall .*\.exe$/i.test(n)) ? 'nsis' : 'manual'; } catch { return 'manual'; }
  }
  if (process.platform === 'darwin') {
    const bundle = macBundle();
    if (!bundle || bundle.startsWith('/Volumes/')) return 'manual';            // run from the disk image
    try { fs.accessSync(path.dirname(bundle), fs.constants.W_OK); return 'mac'; } catch { return 'manual'; }
  }
  if (process.env.APPIMAGE) {
    try { fs.accessSync(path.dirname(process.env.APPIMAGE), fs.constants.W_OK); return 'appimage'; } catch { return 'manual'; }
  }
  let type = '';
  try { type = fs.readFileSync(path.join(process.resourcesPath, 'package-type'), 'utf8').trim(); } catch {}
  // .rpm: not tried yet on a real system, so its users get the release page for now
  return type === 'deb' && onPath('pkexec') ? type : 'manual';
}
function macBundle() {
  const b = path.resolve(process.execPath, '..', '..', '..');
  return b.endsWith('.app') ? b : null;
}

class Updater {
  /** settings: the Settings store; onChange(state): every state change; say(text): the panda speaks. */
  constructor({ settings, onChange, say }) {
    this.settings = settings; this.onChange = onChange; this.say = say;
    this.kind = installKind();
    this.state = { status: 'idle', current: app.getVersion(), kind: this.kind, page: PAGE };
    this.updater = null; this.info = null; this.timer = null; this.macFile = null;
  }

  enabled() { return app.isPackaged && this.kind !== 'store' && this.settings.get().updates?.check !== false; }
  set(patch) { this.state = { ...this.state, ...patch }; try { this.onChange?.(this.state); } catch {} }

  start() {
    clearTimeout(this.first); clearInterval(this.timer);
    if (!this.enabled()) return;
    this.first = setTimeout(() => this.check(), FIRST_CHECK_MS);
    this.timer = setInterval(() => this.check(), EVERY_MS);
  }
  stop() { clearTimeout(this.first); clearInterval(this.timer); }

  load() {
    if (this.updater) return this.updater;
    const { autoUpdater } = require('electron-updater');
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = false;
    autoUpdater.allowDowngrade = false;
    autoUpdater.allowPrerelease = false;
    // the previous version's blockmap is not in the newest release: always the whole file
    autoUpdater.disableDifferentialDownload = true;
    autoUpdater.logger = process.env.POFUDUK_DEBUG ? console : null;
    // POFUDUK_UPDATE_FEED: tests serve a newer build from a local folder
    autoUpdater.setFeedURL({ provider: 'generic', url: process.env.POFUDUK_UPDATE_FEED || FEED });
    autoUpdater.on('download-progress', (p) => this.set({ status: 'downloading', percent: Math.round(p.percent || 0) }));
    autoUpdater.on('error', (e) => { if (this.state.status === 'downloading' || this.state.status === 'installing') this.fail(e); });
        this.updater = autoUpdater;
    return autoUpdater;
  }

  /** manual: asked from Settings, so "up to date" and errors are shown; otherwise quiet. */
  async check(manual = false) {
    if (!app.isPackaged) { if (manual) this.set({ status: 'error', error: 'Kaynak koddan çalışıyor: güncellemek için git pull yeterli.' }); return this.state; }
    if (['checking', 'downloading', 'installing'].includes(this.state.status) || this.kind === 'store') return this.state;
    const before = this.state.status;
    this.set({ status: 'checking', error: '', detail: '' });
    try {
      const r = await this.load().checkForUpdates();
      const info = r?.updateInfo, newer = !!r?.isUpdateAvailable;
      if (!newer || !info?.version) { this.set({ status: 'none', checkedAt: Date.now() }); return this.state; }
      this.info = info;
      this.set({ status: 'available', version: info.version, checkedAt: Date.now() });
      const s = this.settings.get();
      if (s.updates?.announced !== info.version) {
        this.settings.set({ updates: { announced: info.version } });
        this.say?.(`Yeni sürümüm çıktı: ${info.version}! Sağ tıkla → Güncelle.`);
      }
    } catch (e) {
      // offline, the feed is missing or malformed, no file for this system: no update
      if (manual) this.fail(e);
      else this.set({ status: before === 'available' ? 'available' : 'idle' });
    }
    return this.state;
  }

  /** Download, check and install the announced version, then start again. */
  async install() {
    if (this.kind === 'store' || (this.state.status !== 'available' && this.state.status !== 'error')) return this.state;
    if (!this.info) { await this.check(true); if (this.state.status !== 'available') return this.state; }
    if (this.kind === 'manual') { shell.openExternal(PAGE); return this.state; }
    this.set({ status: 'downloading', percent: 0, error: '', detail: '' });
    try {
      if (this.kind === 'mac') return await this.installMac();
      await this.updater.downloadUpdate();
      this.set({ status: 'installing' });
      if (this.kind === 'appimage') return this.installAppImage();
      // silent, and start again afterwards; a failed .deb install (password refused) keeps this
      // copy running and reports the error
      setImmediate(() => this.updater.quitAndInstall(true, true));
    } catch (e) { this.fail(e); }
    return this.state;
  }

  // error: for the user; detail: the original message, shown on hover
  fail(e) { this.set({ status: 'error', error: friendly(e), detail: String(e?.message || e || '').split('\n')[0].slice(0, 300) }); }

  // AppImage: the downloaded file (checked against its sha512) takes the old one's place: under
  // its own name when the old name carries a version (Pofuduk-0.1.2-….AppImage), else under the
  // old name. A small bash script starts it once this copy has exited. Not electron-updater's
  // own AppImage install: it starts the new copy from this process, which hands it this
  // process's open files, and the old AppImage then stays mounted until the new copy quits.
  // Nor Electron's relaunch: its helper runs from the old AppImage's mount, which goes away as
  // this copy exits, and the new copy never started. The script closes what it inherited first.
  installAppImage() {
    const old = process.env.APPIMAGE, file = this.updater.installerPath;
    const entry = (this.info.files || []).find(f => f.url.endsWith('.AppImage'));
    if (!old || !file || !entry) throw new Error('Güncelleme dosyası bulunamadı.');
    const name = path.basename(new URL(entry.url, 'file:///').pathname);
    const dest = /\d+\.\d+\.\d+/.test(path.basename(old)) ? path.join(path.dirname(old), name) : old;
    const temp = path.join(path.dirname(dest), `.${name}.yeni`);
    try { fs.renameSync(file, temp); } catch { fs.copyFileSync(file, temp); fs.rmSync(file, { force: true }); }
    fs.chmodSync(temp, 0o755);
    fs.renameSync(temp, dest);
    if (dest !== old) fs.rmSync(old, { force: true });
    const env = { ...process.env, POFUDUK_PID: String(process.pid), POFUDUK_NEW: dest };
    for (const k of ['APPIMAGE', 'APPDIR', 'ARGV0', 'OWD', 'POFUDUK_REEXEC']) delete env[k];
    // the pet needs X11 (XWayland under Wayland); with the flag the new copy need not restart itself for it
    spawn('/bin/bash', ['-c', [
      'for f in /proc/$$/fd/*; do n=${f##*/}; [ "$n" -gt 2 ] 2>/dev/null && eval "exec $n>&-"; done',
      'while kill -0 "$POFUDUK_PID" 2>/dev/null; do sleep 0.3; done',
      'unset POFUDUK_PID; exec "$POFUDUK_NEW" --ozone-platform=x11',
    ].join('\n')], { detached: true, stdio: 'ignore', cwd: '/', env }).unref();
    setImmediate(() => app.quit());
    return this.state;
  }

  // macOS: the .zip of this architecture from latest-mac.yml, checked against its sha512 and
  // unpacked next to the app; once Pofuduk has quit, a small script swaps the bundles and opens
  // the new one. If the swap fails, the old bundle is put back and opened.
  async installMac() {
    const arch = process.arch;
    const files = this.info.files || [];
    const file = files.find(f => f.url.endsWith('.zip') && f.url.includes(`-${arch}`)) || (arch === 'x64' ? files.find(f => f.url.endsWith('.zip') && !f.url.includes('arm64')) : null);
    if (!file) throw new Error(`Bu Mac için (${arch}) güncelleme dosyası yok.`);
    const base = (process.env.POFUDUK_UPDATE_FEED || FEED).replace(/\/?$/, '/');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pofuduk-update-'));
    const zip = path.join(dir, path.basename(file.url));
    const res = await net.fetch(new URL(file.url, base).toString());
    if (!res.ok) throw new Error(`İndirilemedi (HTTP ${res.status}).`);
    const total = Number(res.headers.get('content-length')) || file.size || 0;
    const hash = crypto.createHash('sha512'); let got = 0;
    await new Promise((resolve, reject) => {
      const out = fs.createWriteStream(zip);
      const body = Readable.fromWeb(res.body);
      body.on('data', (c) => { hash.update(c); got += c.length; if (total) this.set({ status: 'downloading', percent: Math.min(99, Math.round(got / total * 100)) }); });
      body.on('error', reject); out.on('error', reject); out.on('finish', resolve);
      body.pipe(out);
    });
    if (file.sha512 && hash.digest('base64') !== file.sha512) throw new Error('İndirilen dosya doğrulanamadı (sha512 tutmuyor).');
    this.set({ status: 'installing' });
    const unpacked = path.join(dir, 'new');
    await run('/usr/bin/ditto', ['-x', '-k', zip, unpacked]);
    const app2 = fs.readdirSync(unpacked).find(n => n.endsWith('.app'));
    if (!app2) throw new Error('Güncelleme dosyasında uygulama yok.');
    const bundle = macBundle(), fresh = path.join(unpacked, app2), old = `${bundle}.eski`;
    const script = [
      'while kill -0 "$PID" 2>/dev/null; do sleep 0.3; done',
      'rm -rf "$OLD"',
      'if mv "$APP" "$OLD" && mv "$NEW" "$APP"; then rm -rf "$OLD"; else [ -d "$APP" ] || mv "$OLD" "$APP"; fi',
      'xattr -dr com.apple.quarantine "$APP" 2>/dev/null',
      'open "$APP"', 'rm -rf "$DIR"',
    ].join('\n');
    spawn('/bin/sh', ['-c', script], {
      detached: true, stdio: 'ignore',
      env: { ...process.env, PID: String(process.pid), APP: bundle, NEW: fresh, OLD: old, DIR: dir },
    }).unref();
    setImmediate(() => app.quit());
    return this.state;
  }
}

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: 'ignore' });
    p.on('error', reject); p.on('exit', (code) => code === 0 ? resolve() : reject(new Error(`${path.basename(cmd)} ${code} ile bitti.`)));
  });
}

function friendly(e) {
  const m = String(e?.message || e || '');
  if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ETIMEDOUT|ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|net::/i.test(m)) return 'İnternete ulaşılamadı.';
  if (/sha512|checksum/i.test(m)) return 'İndirilen dosya doğrulanamadı.';
  // pkexec exits with 126/127 when the password is refused or no one could be asked; any other
  // code is the package manager's own
  if (/not authorized|authentication agent|dismissed|exited with code (126|127)\b/i.test(m)) return 'Yönetici izni alınamadı. İstersen dosyayı indirme sayfasından kurabilirsin.';
  if (/exited with code \d+/i.test(m)) return `Kurulum tamamlanamadı (${m.match(/exited with code (\d+)/i)[0].replace('exited with code', 'çıkış kodu')}). İstersen dosyayı indirme sayfasından kurabilirsin.`;
  if (/\b404\b|Cannot find channel|latest[-a-z]*\.yml/i.test(m)) return 'Bu sistem için güncelleme bilgisi bulunamadı.';
  return m.split('\n')[0].slice(0, 200) || 'Bilinmeyen hata.';
}

module.exports = { Updater, installKind, PAGE };
