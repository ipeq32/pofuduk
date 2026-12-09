// A tiny session-bus client that does one thing: own a bus name and receive calls of one
// method that carries one string (Linux only). Pofuduk uses it to get the window list from a
// one-shot KWin script (see kwin.js). Sending other calls is left to `busctl`.
//
// D-Bus wire format, the parts used here: a 16-byte fixed header (endianness, type, flags,
// version, body length, serial, header-field array length), the header-field array a(yv)
// padded to 8, then the body. Reads are framed by those lengths, so split and joined socket
// reads are fine.
const net = require('net');
const os = require('os');

const T_CALL = 1, T_RETURN = 2, T_ERROR = 3;
const F_NO_REPLY = 1;
const H = { PATH: 1, INTERFACE: 2, MEMBER: 3, ERROR_NAME: 4, REPLY_SERIAL: 5, DESTINATION: 6, SENDER: 7, SIGNATURE: 8 };

function busAddress() {
  const a = process.env.DBUS_SESSION_BUS_ADDRESS || `unix:path=/run/user/${process.getuid?.()}/bus`;
  for (const part of a.split(';')) {
    const m = part.match(/^unix:(.*)$/); if (!m) continue;
    const kv = Object.fromEntries(m[1].split(',').map(x => { const i = x.indexOf('='); return [x.slice(0, i), decodeURIComponent(x.slice(i + 1))]; }));
    if (kv.path) return kv.path;
    if (kv.abstract) return `\0${kv.abstract}`;
  }
  return null;
}

// ---- writing (little endian) -------------------------------------------------------------
class W {
  constructor() { this.parts = []; this.len = 0; }
  pad(n) { const p = (n - (this.len % n)) % n; if (p) this.raw(Buffer.alloc(p)); }
  raw(b) { this.parts.push(b); this.len += b.length; }
  byte(v) { this.raw(Buffer.from([v])); }
  u32(v) { this.pad(4); const b = Buffer.alloc(4); b.writeUInt32LE(v >>> 0); this.raw(b); }
  str(s) { const b = Buffer.from(String(s), 'utf8'); this.u32(b.length); this.raw(b); this.byte(0); }
  sig(s) { const b = Buffer.from(s, 'ascii'); this.byte(b.length); this.raw(b); this.byte(0); }
  buf() { return Buffer.concat(this.parts, this.len); }
}
function message(type, flags, serial, fields, body = null) {
  // body: { sig, write(w) } written with offsets relative to the body start (it starts 8-aligned)
  const bw = new W(); if (body) body.write(bw);
  const bodyBuf = bw.buf();
  const w = new W();
  w.raw(Buffer.from(['l'.charCodeAt(0), type, flags, 1]));
  w.u32(bodyBuf.length); w.u32(serial);
  const fw = new W(); fw.len = 16;            // field offsets count from the message start
  for (const [code, sig, val] of fields) {
    fw.pad(8); fw.byte(code); fw.sig(sig);
    if (sig === 'u') fw.u32(val); else if (sig === 'g') fw.sig(val); else fw.str(val);
  }
  const fieldsBuf = Buffer.concat(fw.parts, fw.len - 16);
  w.u32(fieldsBuf.length); w.raw(fieldsBuf); w.pad(8);
  w.raw(bodyBuf);
  return w.buf();
}

// ---- reading ----------------------------------------------------------------------------------
function parse(buf) {
  const le = buf[0] === 0x6c;                   // 'l' little, 'B' big
  const u32 = (o) => (le ? buf.readUInt32LE(o) : buf.readUInt32BE(o));
  const type = buf[1], flags = buf[2], bodyLen = u32(4), serial = u32(8), fieldsLen = u32(12);
  const fields = {};
  let o = 16; const end = 16 + fieldsLen;
  const align = (n) => { o += (n - (o % n)) % n; };
  while (o < end) {
    align(8); if (o >= end) break;
    const code = buf[o]; o += 1;
    const sl = buf[o]; const sig = buf.toString('ascii', o + 1, o + 1 + sl); o += sl + 2;
    if (sig === 'u') { align(4); fields[code] = u32(o); o += 4; }
    else if (sig === 'g') { const l = buf[o]; fields[code] = buf.toString('ascii', o + 1, o + 1 + l); o += l + 2; }
    else if (sig === 's' || sig === 'o') { align(4); const l = u32(o); fields[code] = buf.toString('utf8', o + 4, o + 4 + l); o += 4 + l + 1; }
    else break;                                   // not a field this client needs
  }
  let bodyStart = end; bodyStart += (8 - (bodyStart % 8)) % 8;
  const body = buf.subarray(bodyStart, bodyStart + bodyLen);
  let arg0 = null;
  if (fields[H.SIGNATURE] && fields[H.SIGNATURE][0] === 's' && body.length >= 4) {
    const l = le ? body.readUInt32LE(0) : body.readUInt32BE(0);
    arg0 = body.toString('utf8', 4, 4 + l);
  }
  if (fields[H.SIGNATURE] === 'u' && body.length >= 4) arg0 = le ? body.readUInt32LE(0) : body.readUInt32BE(0);
  return { type, flags, serial, fields, arg0 };
}
function frameLength(buf) {
  if (buf.length < 16) return 0;
  const le = buf[0] === 0x6c;
  const bodyLen = le ? buf.readUInt32LE(4) : buf.readUInt32BE(4);
  const fieldsLen = le ? buf.readUInt32LE(12) : buf.readUInt32BE(12);
  let n = 16 + fieldsLen; n += (8 - (n % 8)) % 8;
  return n + bodyLen;
}

/**
 * Own `name` on the session bus and call onCall(member, string) for calls to `iface` on `path`.
 * Resolves to { close(), unique } once the name is owned.
 */
function receive({ name, path, iface, onCall, timeoutMs = 4000 }) {
  return new Promise((resolve, reject) => {
    const addr = busAddress(); if (!addr) { reject(new Error('no session bus')); return; }
    const sock = net.createConnection({ path: addr });
    let stage = 'auth', inbuf = Buffer.alloc(0), serial = 0, unique = null, done = false;
    const pending = new Map();
    const timer = setTimeout(() => fail(new Error('session bus timeout')), timeoutMs);
    const fail = (e) => { if (done) return; done = true; clearTimeout(timer); sock.destroy(); reject(e); };
    const call = (dest, p, ifc, member, body) => new Promise((res, rej) => {
      const s = ++serial; pending.set(s, { res, rej });
      const fields = [[H.PATH, 'o', p], [H.DESTINATION, 's', dest], [H.INTERFACE, 's', ifc], [H.MEMBER, 's', member]];
      if (body) fields.push([H.SIGNATURE, 'g', body.sig]);
      sock.write(message(T_CALL, 0, s, fields, body));
    });
    const reply = (m, ok = true) => {
      if (m.flags & F_NO_REPLY || !m.fields[H.SENDER]) return;
      const s = ++serial;
      const fields = [[H.REPLY_SERIAL, 'u', m.serial], [H.DESTINATION, 's', m.fields[H.SENDER]]];
      if (!ok) fields.push([H.ERROR_NAME, 's', 'org.freedesktop.DBus.Error.UnknownMethod']);
      sock.write(message(ok ? T_RETURN : T_ERROR, 1, s, fields));
    };
    sock.on('error', fail);
    sock.on('close', () => { if (!done) fail(new Error('session bus closed')); });
    sock.on('connect', () => {
      const uid = String(process.getuid ? process.getuid() : os.userInfo().uid);
      sock.write(Buffer.concat([Buffer.from([0]), Buffer.from(`AUTH EXTERNAL ${Buffer.from(uid).toString('hex')}\r\n`)]));
    });
    sock.on('data', async (chunk) => {
      inbuf = inbuf.length ? Buffer.concat([inbuf, chunk]) : chunk;
      if (stage === 'auth') {
        const i = inbuf.indexOf('\r\n'); if (i < 0) return;
        const line = inbuf.toString('ascii', 0, i); inbuf = inbuf.subarray(i + 2);
        if (!line.startsWith('OK')) { fail(new Error(`bus auth: ${line}`)); return; }
        sock.write('BEGIN\r\n'); stage = 'run';
        try {
          const hello = call('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'Hello');
          const req = call('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'RequestName', { sig: 'su', write: (w) => { w.str(name); w.u32(4); } });
          unique = (await hello).arg0;
          const r = (await req).arg0;                       // 1 primary owner, 4 already owner
          if (r !== 1 && r !== 4) { fail(new Error(`bus name ${name} taken (${r})`)); return; }
          done = true; clearTimeout(timer);
          resolve({ unique, close: () => sock.destroy() });
        } catch (e) { fail(e); }
      }
      while (stage === 'run') {
        const n = frameLength(inbuf); if (!n || inbuf.length < n) break;
        const m = parse(inbuf.subarray(0, n)); inbuf = inbuf.subarray(n);
        if (m.type === T_RETURN || m.type === T_ERROR) {
          const p = pending.get(m.fields[H.REPLY_SERIAL]); if (!p) continue;
          pending.delete(m.fields[H.REPLY_SERIAL]);
          if (m.type === T_RETURN) p.res(m); else p.rej(new Error(m.fields[H.ERROR_NAME] || 'dbus error'));
        } else if (m.type === T_CALL) {
          const mine = m.fields[H.PATH] === path && m.fields[H.INTERFACE] === iface;
          reply(m, mine);
          if (mine) try { onCall(m.fields[H.MEMBER], m.arg0); } catch {}
        }
      }
    });
  });
}

module.exports = { receive, busAddress, _test: { message, parse, frameLength } };
