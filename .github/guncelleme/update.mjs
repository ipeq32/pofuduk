// Tests only: in the running app's settings page, asks for an update check and then installs
// what it found, the way the "Şimdi denetle" and "Güncelle" buttons do. Exits non-zero unless
// the check finds `expected`.
//   node update.mjs <port> <expected version>
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const [port, expected] = process.argv.slice(2);
const here = fileURLToPath(new URL('.', import.meta.url));
const cdp = (expr, wait = '90', timeout = 180000) => JSON.parse(execFileSync(process.execPath, [`${here}cdp.mjs`, port, 'settings/index.html', expr, wait], { encoding: 'utf8', timeout }).trim());
console.log('kind:', JSON.stringify(cdp('window.pofuduk.invoke("app:state").then(s => ({ version: s.version, update: s.update }))')));
const found = cdp('window.pofuduk.invoke("update:check")');
console.log('check:', JSON.stringify(found));
if (found.status !== 'available' || found.version !== expected) process.exit(1);
// the app quits while this call is out: no answer is fine
try { console.log('install:', JSON.stringify(cdp('window.pofuduk.invoke("update:install")', '15', 60000))); } catch (e) { console.log('install: (the app went away)'); }
