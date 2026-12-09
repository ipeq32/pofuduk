// For someone who uses Claude only in the desktop app or on claude.ai: Pofuduk thinks with the
// Claude subscription through Claude Code, so Claude Code has to be installed and signed in once.
// One click opens a terminal window that runs Anthropic's official installer (only when Claude
// Code is missing) and then `claude`, whose first start signs in through the browser. Nothing runs
// without that click, and the window shows the commands.
//
// Commands from https://code.claude.com/docs/en/setup (native install, no admin rights):
//   macOS, Linux: curl -fsSL https://claude.ai/install.sh | bash   ->  ~/.local/bin/claude
//   Windows:      irm https://claude.ai/install.ps1 | iex           ->  %USERPROFILE%\.local\bin\claude.exe
// Claude Code needs a Pro, Max or higher plan; the free claude.ai plan does not include it.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const IS_WIN = process.platform === 'win32';
const INSTALL_POSIX = 'curl -fsSL https://claude.ai/install.sh | bash';
const INSTALL_WINDOWS = 'irm https://claude.ai/install.ps1 | iex';
const KEEP_OPEN = 'Enter: kapat / close';

// Linux terminals and how each takes a command, most likely first per desktop
const TERMINALS = {
  konsole: ['-e'], 'gnome-terminal': ['--'], ptyxis: ['--'], kgx: ['--'],
  'xfce4-terminal': ['-x'], 'mate-terminal': ['-x'], tilix: ['-e'], 'x-terminal-emulator': ['-e'],
  kitty: [], alacritty: ['-e'], foot: [], wezterm: ['start', '--'], xterm: ['-e'],
};

const shQuote = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

/** The commands the window runs, as someone would type them. */
function shownCommand(installed) {
  if (installed) return 'claude';
  return `${IS_WIN ? INSTALL_WINDOWS : INSTALL_POSIX}\nclaude`;
}

/** What the terminal runs: PowerShell on Windows, a POSIX shell line elsewhere. */
function script(installed, win = IS_WIN) {
  if (win) {
    const run = installed ? `& '${String(installed).replace(/'/g, "''")}'` : '& "$env:USERPROFILE\\.local\\bin\\claude.exe"';
    return installed ? run : `${INSTALL_WINDOWS}; ${run}`;
  }
  const run = installed ? shQuote(installed) : '"$HOME/.local/bin/claude"';
  const steps = installed ? run : `${INSTALL_POSIX} && ${run}`;
  const shown = installed ? 'claude' : `${INSTALL_POSIX} && claude`;
  // the window stays open afterwards, so a failed download can still be read
  return `echo ${shQuote('$ ' + shown)}; ${steps}; echo; printf '%s ' ${shQuote(KEEP_OPEN)}; read -r _`;
}

function linuxTerminals(env = process.env) {
  const desktop = String(env.XDG_CURRENT_DESKTOP || '').toUpperCase();
  let order = Object.keys(TERMINALS);
  const front = (names) => { order = [...names, ...order.filter(n => !names.includes(n))]; };
  if (desktop.includes('KDE')) front(['konsole']);
  else if (desktop.includes('GNOME')) front(['ptyxis', 'kgx', 'gnome-terminal']);
  else if (desktop.includes('XFCE')) front(['xfce4-terminal']);
  const chosen = path.basename(String(env.TERMINAL || '').trim());
  if (chosen && TERMINALS[chosen]) front([chosen]);
  return order;
}

function which(name, env = process.env) {
  for (const dir of String(env.PATH || '').split(path.delimiter).filter(Boolean)) {
    const f = path.join(dir, name);
    try { fs.accessSync(f, fs.constants.X_OK); if (fs.statSync(f).isFile()) return f; } catch {}
  }
  return null;
}

/** The command that opens a Linux terminal running `text`, or null when none is installed. */
function terminalArgv(text, env = process.env, find = (n) => which(n, env)) {
  for (const name of linuxTerminals(env)) {
    const program = find(name);
    if (program) return [program, ...TERMINALS[name], 'bash', '-c', text];
  }
  return null;
}

/** The environment for the terminal, without what Electron sets for itself. */
function childEnv() {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^ELECTRON_|^CHROME_|^GOOGLE_API_KEY$/.test(k)) delete env[k];
  return env;
}

/** Opens the window. `installed` is the found claude program or null; `text` replaces the
 *  commands (CI probe). Resolves to true if the window was started. */
function open(installed, text = script(installed)) {
  const env = childEnv();
  const start = (file, args, extra = {}) => new Promise((resolve) => {
    let child;
    // detached everywhere: on Windows Node otherwise ties the child to a job that ends it when
    // Pofuduk quits, and an installation or sign-in in progress would close with it
    try { child = spawn(file, args, { env, detached: true, stdio: 'ignore', ...extra }); } catch { return resolve(false); }
    child.once('error', () => resolve(false));
    child.once('spawn', () => { child.unref(); resolve(true); });
  });
  const scriptFile = (name, content) => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pofuduk-')), name);
    fs.writeFileSync(file, content, { mode: 0o700 });
    return file;
  };
  try {
    if (process.platform === 'darwin') {
      // a .command file opens in Terminal without asking for permission to control it
      return start('open', ['-a', 'Terminal', scriptFile('claude-code.command', `#!/bin/bash\n${text}\n`)]);
    }
    if (IS_WIN) {
      // `start` gives PowerShell a console window of its own, which is also its keyboard input
      // (started straight from Electron it would have no console and no input). The commands go
      // in a script file, with a BOM for Windows PowerShell: `start` passes on only a short line.
      const file = scriptFile('claude-code.ps1', `\ufeff${text}\r\n`);
      const line = `start "" powershell.exe -NoProfile -NoExit -ExecutionPolicy Bypass -File "${file}"`;
      return start(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${line}"`], { windowsVerbatimArguments: true });
    }
  } catch { return Promise.resolve(false); }
  const argv = terminalArgv(text, env);
  return argv ? start(argv[0], argv.slice(1)) : Promise.resolve(false);
}

module.exports = { open, script, shownCommand, terminalArgv, linuxTerminals, INSTALL_POSIX, INSTALL_WINDOWS, KEEP_OPEN };
