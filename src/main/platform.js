// What differs between Linux, Windows and macOS, in one place.
const os = require('os');

const P = process.platform;
const IS_LINUX = P === 'linux', IS_WIN = P === 'win32', IS_MAC = P === 'darwin';

/** Short description of the machine for the assistant's system prompt. */
function describe() {
  if (IS_WIN) return `Windows ${os.release()} (${os.arch()})`;
  if (IS_MAC) return `macOS (Darwin ${os.release()}, ${os.arch()})`;
  const desk = process.env.XDG_CURRENT_DESKTOP || process.env.DESKTOP_SESSION || '';
  const session = process.env.XDG_SESSION_TYPE || (process.env.WAYLAND_DISPLAY ? 'wayland' : '');
  let distro = '';
  try { distro = (require('fs').readFileSync('/etc/os-release', 'utf8').match(/^PRETTY_NAME="?([^"\n]+)/m) || [])[1] || ''; } catch {}
  return ['Linux', distro && `(${distro})`, desk, session && `${session} oturumu`].filter(Boolean).join(' ');
}

/** The shell run_command uses: name for the prompt, and how to start it. */
function shell() {
  if (IS_WIN) return { name: 'PowerShell', file: 'powershell.exe', args: (c) => ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', c] };
  if (IS_MAC) return { name: 'zsh', file: '/bin/zsh', args: (c) => ['-c', c] };
  return { name: 'bash', file: 'bash', args: (c) => ['-c', c] };
}

/** Paths are compared case-insensitively where the file system usually is. */
const CASELESS = IS_WIN || IS_MAC;

module.exports = { IS_LINUX, IS_WIN, IS_MAC, describe, shell, CASELESS };
