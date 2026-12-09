// Linux/X11: where the pet window takes clicks, to the pixel.
//
// Electron's window shape (setShape) is the X "bounding" shape: it clips the drawing as well,
// so it has to stay a roomy box around everything the panda might draw. X also has an "input"
// shape: what is outside it still shows, but clicks go through to whatever is below. Window
// managers (KWin, Mutter, …) honour it. Electron has no call for an arbitrary input shape, so
// this file speaks the few X11 requests it needs over its own connection: QueryExtension,
// ShapeQueryVersion, ShapeRectangles and ShapeGetRectangles (tests).
const net = require('net');
const fs = require('fs');
const os = require('os');
const path = require('path');

const SK_BOUNDING = 0, SK_INPUT = 2, SO_SET = 0;

function displayNumber() {
  const m = String(process.env.DISPLAY || '').match(/^(?:unix)?:(\d+)(?:\.\d+)?$/);
  return m ? m[1] : null;                         // only a local display
}

// ~/.Xauthority entries: family(2) address number name data, each a 2-byte length + bytes
function cookieFor(num) {
  const file = process.env.XAUTHORITY || path.join(os.homedir(), '.Xauthority');
  let buf; try { buf = fs.readFileSync(file); } catch { return null; }
  const host = os.hostname(); let o = 0; const found = [];
  const str = () => { const n = buf.readUInt16BE(o); const b = buf.subarray(o + 2, o + 2 + n); o += 2 + n; return b; };
  try {
    while (o + 2 <= buf.length) {
      const family = buf.readUInt16BE(o); o += 2;
      const address = str().toString('latin1'), number = str().toString('latin1'), name = str().toString('latin1'), data = str();
      if (name !== 'MIT-MAGIC-COOKIE-1' || (number && number !== num)) continue;
      // local entries for this host first, then wildcard ones
      const rank = family === 256 && address === host ? 0 : family === 65535 ? 1 : 2;
      found.push({ rank, name, data });
    }
  } catch {}
  found.sort((a, b) => a.rank - b.rank);
  return found[0] || null;
}

const pad4 = (n) => (4 - (n % 4)) % 4;

class X11Input {
  constructor({ log = () => {} } = {}) { this.log = log; this.sock = null; this.ready = null; this.seq = 0; this.pending = new Map(); this.buf = Buffer.alloc(0); this.shape = null; }

  connect() {
    if (this.ready) return this.ready;
    this.ready = new Promise((resolve, reject) => {
      const num = displayNumber(); if (num == null) { reject(new Error('no local X display')); return; }
      const auth = cookieFor(num);
      const sock = net.createConnection({ path: `/tmp/.X11-unix/X${num}` });
      let setup = true;
      const timer = setTimeout(() => { sock.destroy(); reject(new Error('X11 connect timeout')); }, 3000);
      sock.on('error', (e) => { clearTimeout(timer); reject(e); this.close(); });
      sock.on('close', () => { this.sock = null; for (const p of this.pending.values()) p.rej(new Error('X11 closed')); this.pending.clear(); });
      sock.on('connect', () => {
        const name = Buffer.from(auth ? auth.name : ''), data = auth ? auth.data : Buffer.alloc(0);
        const head = Buffer.alloc(12);
        head.write('l', 0, 'latin1'); head.writeUInt16LE(11, 2); head.writeUInt16LE(0, 4);
        head.writeUInt16LE(name.length, 6); head.writeUInt16LE(data.length, 8);
        sock.write(Buffer.concat([head, name, Buffer.alloc(pad4(name.length)), data, Buffer.alloc(pad4(data.length))]));
      });
      sock.on('data', async (chunk) => {
        this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
        if (setup) {
          if (this.buf.length < 8) return;
          const total = 8 + this.buf.readUInt16LE(6) * 4;
          if (this.buf.length < total) return;
          const status = this.buf[0], reason = this.buf.toString('latin1', 8, 8 + this.buf[1]);
          this.buf = this.buf.subarray(total); setup = false; clearTimeout(timer);
          if (status !== 1) { reject(new Error(`X11 setup refused: ${reason || status}`)); this.close(); return; }
          this.sock = sock;
          try {
            const q = await this.request(this.queryExtension('SHAPE'), true);
            if (!q.readUInt8(8)) throw new Error('no SHAPE extension');
            this.shape = q.readUInt8(9);
            const v = await this.request(this.shapeReq(0, Buffer.alloc(0)), true);
            const major = v.readUInt16LE(8), minor = v.readUInt16LE(10);
            if (major < 1 || (major === 1 && minor < 1)) throw new Error(`SHAPE ${major}.${minor} has no input shapes`);
            resolve(this);
          } catch (e) { reject(e); this.close(); }
          return;
        }
        this.drain();
      });
    });
    this.ready.catch((e) => { this.log('[x11]', e.message); });
    return this.ready;
  }

  drain() {
    while (this.buf.length >= 32) {
      const type = this.buf[0];
      const len = type === 1 || type === 35 ? 32 + this.buf.readUInt32LE(4) * 4 : 32;
      if (this.buf.length < len) return;
      const msg = this.buf.subarray(0, len); this.buf = this.buf.subarray(len);
      const seq = msg.readUInt16LE(2);
      if (type === 1) { const p = this.pending.get(seq); if (p) { this.pending.delete(seq); p.res(msg); } }
      else if (type === 0) {
        const p = this.pending.get(seq), err = new Error(`X11 error ${msg[1]} (request ${msg[10]}.${msg.readUInt16LE(8)})`);
        if (p) { this.pending.delete(seq); p.rej(err); } else this.log('[x11]', err.message);
      }
      // events are not selected; anything else is ignored
    }
  }

  // send a request; replies resolve with the whole reply message
  request(buf, reply = false) {
    if (!this.sock) return Promise.reject(new Error('X11 not connected'));
    const seq = this.seq = (this.seq + 1) & 0xffff;
    this.sock.write(buf);
    if (!reply) return Promise.resolve(null);
    return new Promise((res, rej) => {
      this.pending.set(seq, { res, rej });
      setTimeout(() => { if (this.pending.delete(seq)) rej(new Error('X11 reply timeout')); }, 3000);
    });
  }
  queryExtension(name) {
    const n = Buffer.from(name, 'latin1'), b = Buffer.alloc(8 + n.length + pad4(n.length));
    b[0] = 98; b.writeUInt16LE(b.length / 4, 2); b.writeUInt16LE(n.length, 4); n.copy(b, 8);
    return b;
  }
  shapeReq(minor, body) {
    const b = Buffer.alloc(4 + body.length);
    b[0] = this.shape; b[1] = minor; b.writeUInt16LE(b.length / 4, 2); body.copy(b, 4);
    return b;
  }

  // rects: [[x, y, w, h], …] in the window's X pixels
  async setInputShape(xid, rects) {
    await this.connect();
    const body = Buffer.alloc(12 + rects.length * 8);
    body[0] = SO_SET; body[1] = SK_INPUT; body[2] = 0;          // unsorted
    body.writeUInt32LE(xid >>> 0, 4); body.writeInt16LE(0, 8); body.writeInt16LE(0, 10);
    rects.forEach(([x, y, w, h], i) => { const o = 12 + i * 8; body.writeInt16LE(x, o); body.writeInt16LE(y, o + 2); body.writeUInt16LE(w, o + 4); body.writeUInt16LE(h, o + 6); });
    await this.request(this.shapeReq(1, body));
  }
  // for tests: the rectangles of one of the window's shapes
  async getShape(xid, kind = SK_INPUT) {
    await this.connect();
    const body = Buffer.alloc(8); body.writeUInt32LE(xid >>> 0, 0); body[4] = kind;
    const r = await this.request(this.shapeReq(8, body), true);
    const n = r.readUInt32LE(8), out = [];
    for (let i = 0; i < n; i++) { const o = 32 + i * 8; out.push([r.readInt16LE(o), r.readInt16LE(o + 2), r.readUInt16LE(o + 4), r.readUInt16LE(o + 6)]); }
    return out;
  }
  close() { try { this.sock?.destroy(); } catch {} this.sock = null; }
}

// the X window id of a BrowserWindow (an unsigned long in the native handle buffer)
function xidOf(win) { const b = win.getNativeWindowHandle(); return b.length >= 4 ? b.readUInt32LE(0) : 0; }

module.exports = { X11Input, xidOf, cookieFor, displayNumber, SK_BOUNDING, SK_INPUT };
