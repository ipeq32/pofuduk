// app://pofuduk/... serves the UI from a fixed set of folders inside the app.
// Nothing outside these roots is reachable, and three.js bare imports are rewritten
// so pages can run with a strict CSP (no inline import maps needed).
const { protocol } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..', '..');
const THREE_URL = 'app://pofuduk/vendor/three/three.module.js';

const MOUNTS = {
  'ui/': path.join(ROOT, 'src', 'renderer'),
  'assets/': path.join(ROOT, 'assets'),
  'vendor/three/': path.join(ROOT, 'node_modules', 'three', 'build'),
  // packaged builds carry the three.js add-ons they use in vendor/ (installers drop "examples" folders)
  'vendor/three-jsm/': [path.join(ROOT, 'vendor', 'three-jsm'), path.join(ROOT, 'node_modules', 'three', 'examples', 'jsm')].find(d => fs.existsSync(d)) || path.join(ROOT, 'node_modules', 'three', 'examples', 'jsm'),
  'vendor/fonts/': path.join(ROOT, 'node_modules', '@fontsource-variable', 'nunito', 'files'),
};

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.glb': 'model/gltf-binary', '.woff2': 'font/woff2', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg',
};

function registerSchemes() {
  protocol.registerSchemesAsPrivileged([
    { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: false, stream: true } },
  ]);
}

function resolveRequest(url) {
  const u = new URL(url);
  if (u.host !== 'pofuduk') return null;
  const rel = decodeURIComponent(u.pathname).replace(/^\/+/, '');
  for (const [prefix, dir] of Object.entries(MOUNTS)) {
    if (!rel.startsWith(prefix)) continue;
    const target = path.resolve(dir, rel.slice(prefix.length));
    if (target !== dir && !target.startsWith(dir + path.sep)) return null; // traversal
    return { target, prefix };
  }
  return null;
}

const misses = [];   // URLs answered with 404 (the --smoke check reports them)
function notFound(url) { if (misses.length < 20) misses.push(url); return new Response('Not found', { status: 404 }); }

function handle() {
  protocol.handle('app', async (request) => {
    const r = resolveRequest(request.url);
    if (!r) return notFound(request.url);
    let stat;
    try { stat = fs.statSync(r.target); } catch { return notFound(request.url); }
    if (!stat.isFile()) return notFound(request.url);
    const ext = path.extname(r.target).toLowerCase();
    const headers = { 'content-type': MIME[ext] || 'application/octet-stream', 'cache-control': 'no-cache' };
    if (ext === '.js' && (r.prefix === 'vendor/three-jsm/')) {
      const src = fs.readFileSync(r.target, 'utf8').replace(/from\s+['"]three['"]/g, `from '${THREE_URL}'`);
      return new Response(src, { headers });
    }
    // read through Electron's fs, which also reads inside the packaged app.asar
    return new Response(await fs.promises.readFile(r.target), { headers });
  });
}

function addMount(prefix, dir) { MOUNTS[prefix] = path.resolve(dir); }

module.exports = { registerSchemes, handle, addMount, ROOT, misses };
