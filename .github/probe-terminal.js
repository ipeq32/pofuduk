// CI check of the Claude Code setup window: opens it the way the button does, with a stand-in
// command that writes whether it got a real terminal (keyboard input, not a file or a pipe), then
// stays open a while for a screenshot. Run with Electron's own binary as Node, so on Windows the
// parent has no console, like the app:  ELECTRON_RUN_AS_NODE=1 <electron> .github/probe-terminal.js OUT
const fs = require('fs');
const path = require('path');
const setup = require('../src/main/claude-setup.js');

const out = path.resolve(process.argv[2]);
fs.rmSync(out, { force: true });
const text = process.platform === 'win32'
  ? `$log = '${out}.log'; 'started' | Out-File -Encoding ascii $log; try { $ErrorActionPreference = 'Stop'; $Host.UI.RawUI.WindowTitle = 'Pofuduk probe'; Add-Type -Name K -Namespace P -MemberDefinition '[DllImport("kernel32.dll")] public static extern System.IntPtr GetConsoleWindow(); [DllImport("user32.dll")] public static extern bool IsWindowVisible(System.IntPtr h);'; $h = [P.K]::GetConsoleWindow(); 'in=' + [Console]::IsInputRedirected + ' out=' + [Console]::IsOutputRedirected + ' window=' + $h + ' visible=' + [P.K]::IsWindowVisible($h) | Out-File -Encoding ascii '${out}' } catch { 'error: ' + $_ | Out-File -Append -Encoding ascii $log }; Write-Host 'Pofuduk probe'; Start-Sleep 40; exit`
  : `{ [ -t 0 ] && echo in=tty || echo in=redirected; } > '${out}'; echo 'Pofuduk probe'; sleep 40; exit`;
setup.open(null, text).then((opened) => {
  fs.writeFileSync(out.replace(/\.txt$/, '') + '.opened', String(opened));
  process.exit(opened ? 0 : 1);
});
