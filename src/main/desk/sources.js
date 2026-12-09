// Where the other apps' windows are, so the panda can sit on their top edges.
// One source per desktop; each returns the visible windows front-most first as
//   [{ id, pid, x, y, w, h }]   (x/y/w/h in the system's own screen units, see Desk.map)
// and nothing else: no titles, no app names. KWin also says where the pointer is (on Wayland
// an X11 app only knows that while the pointer is over an X11 window): { windows, cursor }.
//
//   KDE Plasma (Wayland and X11): a one-shot KWin script walks the window list once, sends it
//     back over the session bus to a name this process owns, and is unloaded right away.
//     Nothing stays installed or running inside KWin.
//   Windows: a small PowerShell helper (EnumWindows + DWM frame bounds), kept running while
//     the panda is using it and closed after a minute of quiet.
//   macOS: an osascript (JXA) helper reading CGWindowListCopyWindowInfo. Window bounds need no
//     permission (only window titles would, and they are not read).
// Other Linux desktops (GNOME on Wayland, …) offer no way to read window positions.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, spawn } = require('child_process');
const { IS_LINUX, IS_WIN, IS_MAC } = require('../platform');

const busctl = (args, timeout = 3000) => new Promise((resolve) => {
  execFile('busctl', ['--user', ...args], { timeout, windowsHide: true }, (e, out, err) => resolve({ ok: !e, out: String(out || '').trim(), err: String(err || '').trim() }));
});

// ---- KDE Plasma ------------------------------------------------------------------------------
const KWIN_SCRIPT = (bus) => `// Pofuduk: reports where windows are, once, then stops. Loaded and unloaded by Pofuduk.
(function () {
  var out = [], list = workspace.stackingOrder, desk = workspace.currentDesktop, act = workspace.currentActivity;
  for (var i = list.length - 1; i >= 0; i--) {
    var w = list[i];
    try {
      if (w.deleted || w.minimized || w.hidden || w.desktopWindow || w.dock) continue;
      if (!w.normalWindow && !w.dialog) continue;
      var onDesk = w.onAllDesktops || (w.desktops ? w.desktops.indexOf(desk) >= 0 : w.desktop === desk);
      if (!onDesk) continue;
      if (w.activities && w.activities.length && act && w.activities.indexOf(act) < 0) continue;
      var g = w.frameGeometry;
      out.push({ id: String(w.internalId || i), pid: w.pid, x: g.x, y: g.y, w: g.width, h: g.height, full: !!w.fullScreen });
    } catch (e) {}
  }
  var c = null; try { c = { x: workspace.cursorPos.x, y: workspace.cursorPos.y }; } catch (e) {}
  callDBus('${bus}', '/io/pofuduk/Desk', 'io.pofuduk.Desk', 'Report', JSON.stringify({ windows: out, cursor: c }));
})();
`;

class KWinSource {
  constructor() {
    this.kind = 'kwin';
    this.bus = `io.pofuduk.Desk${process.pid}`;
    this.plugin = `pofuduk-desk-${process.pid}`;
    this.waiting = null; this.queue = Promise.resolve(); this.recv = null; this.file = null;
  }
  static async detect() {
    if (!IS_LINUX) return false;
    const r = await busctl(['call', 'org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'NameHasOwner', 's', 'org.kde.KWin'], 2000);
    return r.ok && /true/.test(r.out);
  }
  async setup() {
    if (this.recv) return;
    const { receive } = require('./dbus-receiver');
    this.recv = await receive({
      name: this.bus, path: '/io/pofuduk/Desk', iface: 'io.pofuduk.Desk',
      onCall: (member, s) => { if (member === 'Report' && this.waiting) { const w = this.waiting; this.waiting = null; w(s); } },
    });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pofuduk-desk-'));
    this.file = path.join(dir, 'desk.js');
    fs.writeFileSync(this.file, KWIN_SCRIPT(this.bus), { mode: 0o600 });
    await busctl(['call', 'org.kde.KWin', '/Scripting', 'org.kde.kwin.Scripting', 'unloadScript', 's', this.plugin]);
  }
  list() {
    // one at a time: the script name is per process
    const job = this.queue.then(() => this._list());
    this.queue = job.catch(() => {});
    return job;
  }
  async _list() {
    await this.setup();
    const got = new Promise((res) => { this.waiting = res; setTimeout(() => { if (this.waiting === res) { this.waiting = null; res(null); } }, 1500); });
    const load = await busctl(['call', 'org.kde.KWin', '/Scripting', 'org.kde.kwin.Scripting', 'loadScript', 'ss', this.file, this.plugin]);
    const id = (load.out.match(/^i (-?\d+)/) || [])[1];
    try {
      if (!load.ok || id == null || Number(id) < 0) throw new Error(`KWin script load failed ${load.err || load.out}`);
      const run = await busctl(['call', 'org.kde.KWin', `/Scripting/Script${id}`, 'org.kde.kwin.Script', 'run']);
      if (!run.ok) throw new Error(`KWin script run failed ${run.err}`);
      const s = await got;
      if (!s) throw new Error('KWin did not answer');
      return JSON.parse(s);
    } finally {
      this.waiting = null;
      await busctl(['call', 'org.kde.KWin', '/Scripting', 'org.kde.kwin.Scripting', 'unloadScript', 's', this.plugin]);
    }
  }
  close() {
    try { this.recv?.close(); } catch {}
    this.recv = null;
    if (this.file) { try { fs.rmSync(path.dirname(this.file), { recursive: true, force: true }); } catch {} this.file = null; }
  }
}

// ---- Windows and macOS: a helper process answering one JSON line per request line ------------
class HelperSource {
  constructor(kind, cmd, args) { this.kind = kind; this.cmd = cmd; this.args = args; this.proc = null; this.buf = ''; this.waiting = []; this.idle = null; }
  start() {
    const p = spawn(this.cmd, this.args, { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    this.proc = p; this.buf = '';
    p.stdout.setEncoding('utf8');
    p.stdout.on('data', (d) => {
      this.buf += d;
      let i;
      while ((i = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, i).trim(); this.buf = this.buf.slice(i + 1);
        if (!line) continue;
        const w = this.waiting.shift(); if (w) w.res(line);
      }
    });
    const gone = () => { if (this.proc === p) this.proc = null; for (const w of this.waiting.splice(0)) w.rej(new Error(`${this.kind} helper exited`)); };
    p.on('exit', gone); p.on('error', gone);
    p.stdin.on('error', () => {});
  }
  list() {
    if (!this.proc) this.start();
    clearTimeout(this.idle);
    this.idle = setTimeout(() => this.close(), 60_000);
    return new Promise((res, rej) => {
      const w = { res, rej }; this.waiting.push(w);
      const t = setTimeout(() => { const i = this.waiting.indexOf(w); if (i >= 0) { this.waiting.splice(i, 1); rej(new Error(`${this.kind} helper timeout`)); this.close(); } }, 8000);
      w.res = (line) => { clearTimeout(t); try { res(JSON.parse(line)); } catch (e) { rej(e); } };
      w.rej = (e) => { clearTimeout(t); rej(e); };
      this.proc.stdin.write(`${process.pid}\n`);
    });
  }
  close() { clearTimeout(this.idle); const p = this.proc; this.proc = null; try { p?.stdin.end(); p?.kill(); } catch {} }
}

// EnumWindows walks the windows front-most first. Bounds are physical pixels (per-monitor DPI
// aware thread) of the visible frame (DWM), Desk.map turns them into Electron's DIPs.
const WIN_PS = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System; using System.Text; using System.Runtime.InteropServices;
public static class PofudukDesk {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll", EntryPoint = "GetWindowLongW")] static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern int GetWindowTextLengthW(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out RECT r, int n);
  [DllImport("dwmapi.dll", EntryPoint = "DwmGetWindowAttribute")] static extern int DwmGetInt(IntPtr h, int a, out int v, int n);
  public static string List(uint skip) {
    try { SetThreadDpiAwarenessContext(new IntPtr(-4)); } catch {}
    var sb = new StringBuilder("["); bool first = true; var cls = new StringBuilder(64);
    EnumWindows(delegate (IntPtr h, IntPtr l) {
      if (!IsWindowVisible(h) || IsIconic(h) || GetWindowTextLengthW(h) == 0) return true;
      int ex = GetWindowLong(h, -20);
      if ((ex & 0x80) != 0 || (ex & 0x08000000) != 0) return true;          // tool / no-activate windows
      int cloaked; if (DwmGetInt(h, 14, out cloaked, 4) == 0 && cloaked != 0) return true;  // other desktop, hidden app
      uint pid; GetWindowThreadProcessId(h, out pid); if (pid == skip) return true;
      cls.Clear(); GetClassNameW(h, cls, 64); string c = cls.ToString();
      if (c == "Progman" || c == "WorkerW" || c == "Shell_TrayWnd" || c == "Shell_SecondaryTrayWnd") return true;
      RECT r; if (DwmGetWindowAttribute(h, 9, out r, 16) != 0 && !GetWindowRect(h, out r)) return true;
      if (r.R - r.L < 60 || r.B - r.T < 40) return true;
      if (!first) sb.Append(','); first = false;
      sb.Append("{\"id\":\"").Append(h.ToInt64()).Append("\",\"pid\":").Append(pid)
        .Append(",\"x\":").Append(r.L).Append(",\"y\":").Append(r.T).Append(",\"w\":").Append(r.R - r.L).Append(",\"h\":").Append(r.B - r.T).Append('}');
      return true;
    }, IntPtr.Zero);
    return sb.Append(']').ToString();
  }
}
'@
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($line -eq $null) { break }
  try { $out = [PofudukDesk]::List([uint32]$line.Trim()) } catch { $out = '[]' }
  [Console]::Out.WriteLine($out); [Console]::Out.Flush()
}
`;

// CGWindowListCopyWindowInfo lists on-screen windows front-most first, in points with the
// origin at the top-left of the main display: the same space as Electron's screen.
const MAC_JXA = String.raw`
ObjC.import('CoreGraphics'); ObjC.import('Foundation');
var input = $.NSFileHandle.fileHandleWithStandardInput, output = $.NSFileHandle.fileHandleWithStandardOutput;
function list(skip) {
  var ref = $.CGWindowListCopyWindowInfo(1 | 16, 0);          // on screen only, no desktop elements
  var arr = ObjC.deepUnwrap(ObjC.castRefToObject(ref)) || [], out = [];
  for (var i = 0; i < arr.length; i++) {
    var w = arr[i], b = w.kCGWindowBounds;
    if (w.kCGWindowLayer !== 0 || w.kCGWindowOwnerPID === skip || w.kCGWindowAlpha === 0 || !b) continue;
    if (b.Width < 60 || b.Height < 40) continue;
    out.push({ id: String(w.kCGWindowNumber), pid: w.kCGWindowOwnerPID, x: b.X, y: b.Y, w: b.Width, h: b.Height, full: false });
  }
  return JSON.stringify(out);
}
for (;;) {
  var data = input.availableData;
  if (!data || data.length === 0) break;
  var text = $.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding).js.trim().split('\n').pop();
  var res = '[]'; try { res = list(Number(text)); } catch (e) {}
  output.writeData($.NSString.alloc.initWithUTF8String(res + '\n').dataUsingEncoding($.NSUTF8StringEncoding));
}
`;

// A fixed window list for tests: POFUDUK_DESK_FIXTURE=/path/windows.json (front-most first,
// already in Electron's coordinates).
class FixtureSource {
  constructor(file) { this.kind = 'fixture'; this.file = file; }
  async list() { return JSON.parse(fs.readFileSync(this.file, 'utf8')); }
  close() {}
}

async function createSource() {
  if (process.env.POFUDUK_DESK_FIXTURE) return new FixtureSource(process.env.POFUDUK_DESK_FIXTURE);
  if (IS_WIN) return new HelperSource('win32', 'powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(WIN_PS, 'utf16le').toString('base64')]);
  if (IS_MAC) return new HelperSource('darwin', '/usr/bin/osascript', ['-l', 'JavaScript', '-e', MAC_JXA]);
  if (IS_LINUX && await KWinSource.detect()) return new KWinSource();
  return null;
}

module.exports = { createSource, KWinSource, HelperSource, KWIN_SCRIPT, WIN_PS, MAC_JXA };
