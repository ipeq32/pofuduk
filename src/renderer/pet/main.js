// Pofuduk's body: renders the panda, animates it procedurally and runs its little life
// (blinking, wandering, sleeping, reacting to clicks, shakes, pets and finished tasks).
import * as THREE from 'app://pofuduk/vendor/three/three.module.js';
import { loadPanda, SignTexture } from './model.js';
import { Sounds } from '../shared/sounds.js';

const api = window.pofuduk;
const $ = (s) => document.querySelector(s);
const now = () => performance.now();
const rand = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const TAU = Math.PI * 2;

let S = null;
const sounds = new Sounds();
const canvas = $('#scene');
const fx = $('#fx');
const bubbleEl = $('#bubble');

// ---------------------------------------------------------------------------------------------
// scene
// ---------------------------------------------------------------------------------------------
let renderer, scene, camera, root, N, signTex, shadow, pandaBox, signBox, outlineMat;
const VIEW_H = 2.0, VIEW_BOTTOM = -0.03, FOV = 22;

function setupRenderer(quality) {
  renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: quality !== 'saver', powerPreference: 'low-power', premultipliedAlpha: true });
  renderer.setClearColor(0x000000, 0);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, quality === 'smooth' ? 2 : 1.5));
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 50);
  const d = (VIEW_H / 2) / Math.tan(THREE.MathUtils.degToRad(FOV / 2));
  camera.position.set(0, VIEW_BOTTOM + VIEW_H / 2, d);
  camera.lookAt(0, VIEW_BOTTOM + VIEW_H / 2, 0);
  scene.add(new THREE.HemisphereLight(0xffffff, 0xd9cbb8, 1.9));
  const key = new THREE.DirectionalLight(0xffffff, 2.2);
  key.position.set(-1.5, 2.5, 3); scene.add(key);
  const rim = new THREE.DirectionalLight(0xfff1e0, 0.6);
  rim.position.set(2, 1, -2); scene.add(rim);
  resize();
}

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h; camera.updateProjectionMatrix();
  needShape = true;
}
window.addEventListener('resize', () => renderer && resize());

function makeShadow() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d'); const grd = g.createRadialGradient(64, 64, 4, 64, 64, 62);
  grd.addColorStop(0, 'rgba(40,30,30,0.32)'); grd.addColorStop(1, 'rgba(40,30,30,0)');
  g.fillStyle = grd; g.fillRect(0, 0, 128, 128);
  const m = new THREE.Mesh(new THREE.PlaneGeometry(0.75, 0.32), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false }));
  m.rotation.x = -Math.PI / 2; m.position.y = 0.002; m.renderOrder = -1;
  return m;
}

// ---- accessories (procedural, attached to contract nodes) --------------------------------------
let accessory = null;
function applyAccessory(kind) {
  if (accessory) { accessory.parent?.remove(accessory); accessory = null; }
  if (!kind || kind === 'none' || !N.Head) return;
  const toon = (c) => new THREE.MeshToonMaterial({ color: c });
  const g = new THREE.Group(); g.name = 'Accessory';
  if (kind === 'bow') {
    const m = toon(0xf37f9f);
    for (const s of [1, -1]) { const w = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.09, 16), m); w.rotation.z = s * Math.PI / 2; w.position.x = s * 0.045; g.add(w); }
    g.add(new THREE.Mesh(new THREE.SphereGeometry(0.025, 12, 10), m));
    g.position.set(-0.13, 0.39, 0.1); g.rotation.z = 0.35; N.Head.add(g);
  } else if (kind === 'scarf') {
    const m = toon(0xe2556a);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.045, 12, 32), m); ring.rotation.x = Math.PI / 2 - 0.15; ring.scale.set(1.05, 0.95, 1); g.add(ring);
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.15, 0.03), m); tail.position.set(0.1, -0.07, 0.17); tail.rotation.z = 0.2; g.add(tail);
    g.position.set(0, 0.3, 0.0); N.Body.add(g);
  } else if (kind === 'leaf') {
    const m = toon(0x8fd694);
    const leaf = new THREE.Mesh(new THREE.SphereGeometry(0.05, 12, 10), m); leaf.scale.set(0.5, 1.5, 0.15); leaf.position.y = 0.06; g.add(leaf);
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.05, 6), toon(0x559d59)); g.add(stem);
    g.position.set(0.05, 0.44, 0.02); g.rotation.z = -0.4; N.Head.add(g);
  }
  accessory = g;
}

// ---------------------------------------------------------------------------------------------
// state
// ---------------------------------------------------------------------------------------------
const st = {
  status: 'idle',            // from main: idle | working | waiting
  sleeping: false, sleepSince: 0,
  walking: false, walkDir: 1,
  held: false, falling: false, vx: 0,
  dizzyUntil: 0, happyUntil: 0, sadUntil: 0, talkUntil: 0, blinkUntil: 0, pettingUntil: 0, yawnUntil: 0,
  action: null,              // { name, start, dur }
  sign: null,                // { kind, since, until }
  lastInteraction: now(),
  nextBlink: now() + 2000, nextLook: now() + 3000, nextIdle: now() + 20000, nextWander: now() + 15000, nextZ: 0, nextHeart: 0,
  look: { y: 0, z: 0, x: 0 },
};
const W = { walk: 0, hold: 0, sleep: 0, work: 0, sign: 0, wave: 0, dance: 0, eat: 0, think: 0, stretch: 0, dizzy: 0, happy: 0, sad: 0 };
const hop = { y: 0, v: 0 };
let squash = 0, spinAngle = 0, spinVel = 0;

function interacted() { st.lastInteraction = now(); if (st.sleeping) wake(true); }

function settingsFps() {
  const q = S?.appearance?.quality || 'balanced';
  return { saver: [20, 10, 5], balanced: [30, 15, 8], smooth: [60, 30, 12] }[q] || [30, 15, 8];
}
function isActive() {
  const t = now();
  return st.held || st.falling || st.walking || st.action || st.sign || t < st.dizzyUntil || t < st.happyUntil || t < st.talkUntil ||
    t < st.pettingUntil || t < st.yawnUntil || Math.abs(hop.v) > 0.01 || hop.y > 0.001 || squash > 0.01 || st.status !== 'idle' ||
    (live.length > 0 && !st.sleeping) || Object.values(W).some(w => w > 0.02 && w < 0.98);
}

function startAction(name, dur) {
  st.action = { name, start: now(), dur };
  if (name === 'spin') { spinVel = TAU * 1.6; sounds.play('whoosh'); }
  if (name === 'jump') { hop.v = 2.4; sounds.play('whoosh'); }
  if (name === 'dance') { musicNotes(dur); }
  if (name === 'eat') { setTimeout(() => sounds.play('munch'), 700); setTimeout(() => sounds.play('munch'), 1600); }
}

function doAction(name) {
  interacted();
  switch (name) {
    case 'wave': startAction('wave', 2200); sounds.play('giggle'); break;
    case 'dance': startAction('dance', 4200); break;
    case 'jump': startAction('jump', 900); break;
    case 'spin': startAction('spin', 1300); break;
    case 'eat': startAction('eat', 3200); break;
    case 'think': startAction('think', 2800); say('Hmm…', 2200); break;
    case 'stretch': startAction('stretch', 1800); break;
    case 'celebrate': celebrate({ kind: 'done', text: 'Yaşasın!', title: '', sound: true }); break;
    case 'sleep': goSleep(); break;
    case 'wake': wake(true); break;
    case 'walk': requestWalk(true); break;
    default: break;
  }
}

function happy(ms = 1200, jump = true) {
  st.happyUntil = Math.max(st.happyUntil, now() + ms);
  if (jump && hop.y < 0.01) hop.v = 1.5;
}

function goSleep() {
  if (st.sleeping || st.status !== 'idle' || st.sign) return;
  if (st.walking) api.invoke('pet:stop-walk');
  st.yawnUntil = now() + 1600; startAction('stretch', 1600); sounds.play('yawn');
  setTimeout(() => { if (st.status === 'idle' && !st.held) { st.sleeping = true; st.sleepSince = now(); } }, 1500);
}
function wake(startled = false) {
  if (!st.sleeping) return;
  st.sleeping = false; st.lastInteraction = now();
  if (startled) { hop.v = 1.8; sounds.play('pop'); mark('!'); }
}

function requestWalk(explicit = false) {
  if (st.held || st.sleeping || st.walking || st.status !== 'idle' || st.sign) return;
  const sx = window.screenX, aw = screen.availWidth, al = screen.availLeft ?? 0;
  const rel = (sx - al) / Math.max(1, aw - window.innerWidth);
  const dir = rel < 0.2 ? 1 : rel > 0.8 ? -1 : (Math.random() < 0.5 ? -1 : 1);
  api.invoke('pet:walk', dir, rand(140, 520), explicit);
}

function celebrate({ kind = 'done', text = 'Bitti!', title = '', say: line = '', sound = true }) {
  wake(false);
  if (st.walking) api.invoke('pet:stop-walk');
  st.action = null;
  const colors = { done: '#4a9b51', error: '#d94a5f', reminder: '#e08a1e', approval: '#5a7fdc' };
  const emoji = { done: '', error: '', reminder: '', approval: '' }[kind];
  signTex?.draw({ text, sub: title, color: colors[kind] || colors.done, emoji });
  const hold = kind === 'approval' ? 10 * 60000 : kind === 'error' ? 3 * 60000 : 4 * 60000;
  st.sign = { kind, since: now(), until: now() + hold };
  if (kind === 'done' || kind === 'reminder') { happy(1800); setTimeout(() => { hop.v = 1.6; }, 520); }
  if (kind === 'error') st.sadUntil = now() + 2500;
  if (sound !== false) sounds.play(kind === 'done' ? 'taskDone' : kind === 'error' ? 'error' : kind === 'reminder' ? 'reminder' : 'approval');
  if (kind === 'done') setTimeout(() => confetti(), 250);
  if (line) setTimeout(() => say(line, 9000), 900);
  needShape = true;
}
function dismissSign(openChat) {
  if (!st.sign) return;
  const kind = st.sign.kind;
  st.sign = null; needShape = true;
  if (openChat && kind !== 'reminder') api.invoke('pet:open-chat');
  happy(800, false);
}

// ---------------------------------------------------------------------------------------------
// bubble & particles
// ---------------------------------------------------------------------------------------------
let bubbleVisible = false, bubbleTimer = null, particles = 0;
function say(text, ms) {
  text = String(text || '').trim();
  if (!text) return;
  const t = bubbleEl.querySelector('.text');
  t.textContent = text.length > 220 ? text.slice(0, 218) + '…' : text;
  bubbleEl.hidden = false; bubbleVisible = true;
  bubbleEl.classList.remove('show'); void bubbleEl.offsetWidth; bubbleEl.classList.add('show');
  const dur = ms ?? clamp(1800 + text.length * 55, 2500, 11000);
  clearTimeout(bubbleTimer);
  bubbleTimer = setTimeout(() => { bubbleEl.hidden = true; bubbleVisible = false; needShape = true; }, dur);
  if (S?.voice?.tts !== 'off') { const ms2 = sounds.babble(text); st.talkUntil = now() + Math.min(ms2, 4000); }
  needShape = true;
}

// DOM particles animated by our own frame loop (not CSS/WAAPI, which would tick at the
// monitor's refresh rate and keep the CPU busy even while the panda sleeps at a few fps).
const live = [];
const easeOut = (k) => 1 - (1 - k) * (1 - k);
function particle(cls, text, frames, dur, { delay = 0, color } = {}) {
  const el = document.createElement('div');
  el.className = `p ${cls}`; if (text) el.textContent = text; if (color) el.style.background = color;
  el.style.opacity = '0';
  fx.appendChild(el); particles++; needShape = true;
  live.push({ el, frames: frames.map((f, i) => ({ s: 1, o: 1, r: 0, offset: i / (frames.length - 1), ...f })), t0: now() + delay, dur });
  return el;
}
function updateParticles() {
  const t = now();
  for (let i = live.length - 1; i >= 0; i--) {
    const p = live[i]; const k = (t - p.t0) / p.dur;
    if (k < 0) continue;
    if (k >= 1) { p.el.remove(); live.splice(i, 1); particles--; if (!particles) needShape = true; continue; }
    const e = easeOut(k); const f = p.frames;
    let j = 0; while (j < f.length - 2 && e > f[j + 1].offset) j++;
    const a = f[j], b = f[j + 1], u = (e - a.offset) / Math.max(1e-6, b.offset - a.offset);
    const L = (m) => a[m] + (b[m] - a[m]) * u;
    p.el.style.transform = `translate(${L('x').toFixed(1)}px, ${L('y').toFixed(1)}px) scale(${L('s').toFixed(3)}) rotate(${L('r').toFixed(1)}deg)`;
    p.el.style.opacity = L('o').toFixed(3);
  }
}
function headTopPx() {
  if (!N?.Head) return { x: window.innerWidth / 2, y: 60 };
  const v = new THREE.Vector3(0, 0.42, 0.05); N.Head.localToWorld(v); v.project(camera);
  return { x: (v.x + 1) / 2 * window.innerWidth, y: (1 - v.y) / 2 * window.innerHeight };
}
function zzz() {
  const h = headTopPx(); const x = h.x + 18, y = h.y - 6;
  particle('z', pick(['z', 'Z', 'z']), [{ x, y, s: 0.6, o: 0 }, { x: x + 10, y: y - 20, s: 1, o: 1, offset: 0.3 }, { x: x + 26, y: y - 55, s: 1.25, o: 0 }], 2600);
}
function heart() {
  const h = headTopPx(); const x = h.x + rand(-30, 25), y = h.y + rand(-5, 10);
  particle('heart', '♥', [{ x, y, s: 0.4, o: 0 }, { x, y: y - 15, s: 1.1, o: 1, offset: 0.3 }, { x: x + rand(-12, 12), y: y - 50, s: 0.9, o: 0 }], 1400);
}
function mark(ch) {
  const h = headTopPx(); const x = h.x + 22, y = h.y - 18;
  particle('mark', ch, [{ x, y: y + 10, s: 0.3, o: 0 }, { x, y, s: 1.15, o: 1, offset: 0.25 }, { x, y, s: 1, o: 1, offset: 0.8 }, { x, y: y - 6, s: 1, o: 0 }], 1300);
}
function musicNotes(dur) {
  const end = now() + dur;
  const tick = () => {
    if (now() > end) return;
    const h = headTopPx(); const x = h.x + rand(-45, 45), y = h.y + rand(-5, 15);
    particle('note', pick(['♪', '♫']), [{ x, y, o: 0 }, { x: x + 6, y: y - 18, o: 1, offset: 0.3 }, { x: x - 6, y: y - 50, o: 0 }], 1500);
    setTimeout(tick, 450);
  };
  tick();
}
const CONFETTI = ['#f39ab2', '#ffcf4a', '#8eaaf0', '#5fb466', '#f0a23b', '#c59af3'];
function confetti() {
  const w = window.innerWidth, top = Math.max(10, headTopPx().y - 40);
  for (let i = 0; i < 34; i++) {
    const x = rand(10, w - 10), y = top + rand(-10, 30);
    particle('confetti', '', [{ x, y, o: 1, r: 0 }, { x: x + rand(-40, 40), y: y + rand(160, 300), o: 0, r: rand(-540, 540) }], rand(1400, 2400), { delay: rand(0, 250), color: pick(CONFETTI) });
  }
}
const stars = [];
function updateStars(on, t) {
  if (on && !stars.length) for (let i = 0; i < 3; i++) { const el = document.createElement('div'); el.className = 'p star'; el.textContent = '★'; fx.appendChild(el); stars.push(el); particles++; }
  if (!on && stars.length) { for (const el of stars.splice(0)) { el.remove(); particles--; } needShape = true; return; }
  if (!on) return;
  const h = headTopPx();
  stars.forEach((el, i) => {
    const a = t * 4 + i * TAU / 3;
    el.style.transform = `translate(${h.x - 8 + Math.cos(a) * 38}px, ${h.y + 2 + Math.sin(a) * 9}px) scale(${0.85 + 0.25 * Math.sin(a)})`;
    el.style.zIndex = Math.sin(a) > 0 ? 2 : 0;
  });
}

// ---------------------------------------------------------------------------------------------
// window shape (clicks outside the panda go to the windows below)
// ---------------------------------------------------------------------------------------------
let needShape = true, lastShape = '', lastShapeAt = 0;
const _v = new THREE.Vector3();
function projectBox(box, obj) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const w = window.innerWidth, h = window.innerHeight;
  for (let i = 0; i < 8; i++) {
    _v.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z);
    obj.localToWorld(_v); _v.project(camera);
    const px = (_v.x + 1) / 2 * w, py = (1 - _v.y) / 2 * h;
    x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py);
  }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}
function signRectPx() { return N?.Sign?.visible && signBox ? projectBox(signBox, N.Sign) : null; }
function updateShape(force) {
  if (!N) return;
  const t = now();
  if (!force && (!needShape || t - lastShapeAt < 120)) return;
  const w = window.innerWidth, h = window.innerHeight;
  const rects = [];
  const pr = projectBox(pandaBox, N.Panda);
  rects.push(pr);
  const sr = signRectPx(); if (sr) rects.push(sr);
  if (bubbleVisible) { const b = bubbleEl.getBoundingClientRect(); rects.push({ x: b.x - 2, y: b.y - 2, width: b.width + 4, height: b.height + 14 }); }
  if (particles > 0) rects.push({ x: 0, y: 0, width: w, height: pr.y + pr.height * 0.5 });
  const clean = rects.map(r => ({ x: Math.max(0, Math.floor(r.x)), y: Math.max(0, Math.floor(r.y)), width: Math.ceil(Math.min(w, r.x + r.width) - Math.max(0, r.x)), height: Math.ceil(Math.min(h, r.y + r.height) - Math.max(0, r.y)) }))
    .filter(r => r.width > 2 && r.height > 2);
  const key = JSON.stringify(clean.map(r => [r.x >> 3, r.y >> 3, r.width >> 3, r.height >> 3]));
  needShape = false; lastShapeAt = t;
  if (key === lastShape && !force) return;
  lastShape = key;
  api.invoke('pet:shape', clean);
}

// ---------------------------------------------------------------------------------------------
// animation
// ---------------------------------------------------------------------------------------------
function damp(cur, target, rate, dt) { return cur + (target - cur) * (1 - Math.exp(-rate * dt)); }
function setRot(o, dx = 0, dy = 0, dz = 0) { if (!o) return; const r = o.userData.rest.r; o.rotation.set(r.x + dx, r.y + dy, r.z + dz); }
function setVis(name, on) { if (N[name] && N[name].visible !== on) N[name].visible = on; }
const _w = new THREE.Vector3();

let clockT = 0;
function animate(dt) {
  const t = (clockT += dt);
  const ms = now();
  const act = st.action && ms - st.action.start < st.action.dur ? st.action.name : null;
  if (st.action && !act) st.action = null;
  const signOn = !!st.sign;

  // ---- layer weights
  const target = {
    walk: st.walking && !st.held ? 1 : 0,
    hold: st.held || st.falling ? 1 : 0,
    sleep: st.sleeping && !st.held ? 1 : 0,
    work: (st.status === 'working' || st.status === 'waiting') && !st.held && !signOn ? 1 : 0,
    sign: signOn && !st.held ? 1 : 0,
    wave: act === 'wave' || (signOn && st.sign.kind !== 'error') ? 1 : 0,
    dance: act === 'dance' ? 1 : 0,
    eat: act === 'eat' ? 1 : 0,
    think: act === 'think' || (st.status === 'waiting' && !signOn) ? 1 : 0,
    stretch: act === 'stretch' ? 1 : 0,
    dizzy: ms < st.dizzyUntil ? 1 : 0,
    happy: ms < st.happyUntil || ms < st.pettingUntil ? 1 : 0,
    sad: ms < st.sadUntil || (signOn && st.sign.kind === 'error') ? 1 : 0,
  };
  for (const k in W) W[k] = damp(W[k], target[k], k === 'hold' ? 14 : 7, dt);

  // ---- hop physics
  hop.v -= 9.8 * dt; hop.y += hop.v * dt;
  if (hop.y <= 0) { if (hop.v < -1.2) squash = Math.min(1, -hop.v * 0.12); hop.y = 0; hop.v = 0; }
  squash = damp(squash, 0, 10, dt);
  if (spinVel > 0) { spinAngle += spinVel * dt; if (spinAngle >= TAU) { spinAngle = 0; spinVel = 0; } }

  // ---- idle look-around & blink
  if (ms > st.nextBlink) { st.blinkUntil = ms + 130; st.nextBlink = ms + rand(2200, 5500) * (Math.random() < 0.15 ? 0.1 : 1); }
  if (ms > st.nextLook) { st.look = Math.random() < 0.35 ? { y: 0, z: 0, x: 0 } : { y: rand(-0.4, 0.4), z: rand(-0.14, 0.14), x: rand(-0.08, 0.1) }; st.nextLook = ms + rand(2500, 7000); }
  const look = { y: 0, z: 0, x: 0 };
  for (const k of ['y', 'z', 'x']) { lookCur[k] = damp(lookCur[k], st.look[k] * (1 - W.sleep) * (1 - W.work * 0.7), 4, dt); look[k] = lookCur[k]; }

  // ---- compose
  const breathF = W.sleep > 0.5 ? 0.28 : 0.45, breathA = 0.012 + 0.012 * W.sleep;
  const breath = Math.sin(t * TAU * breathF);
  const walkPh = t * TAU * 2.2;
  const p = { lift: hop.y, bodyRx: 0, bodyRy: spinAngle, bodyRz: 0, headRx: look.x, headRy: look.y, headRz: look.z,
    armLx: 0, armLz: 0, armRx: 0, armRz: 0, legLx: 0, legRx: 0, earL: 0, earR: 0 };

  // walk: stand up and waddle
  const stand = Math.max(W.walk, W.hold * 0.9);
  p.legLx += stand * (Math.PI / 2 - 0.15); p.legRx += stand * (Math.PI / 2 - 0.15);
  p.lift += W.walk * (standLift + 0.03 * Math.abs(Math.sin(walkPh)));
  p.legLx += W.walk * 0.5 * Math.sin(walkPh); p.legRx -= W.walk * 0.5 * Math.sin(walkPh);
  p.armLx += W.walk * 0.4 * Math.sin(walkPh + Math.PI); p.armRx -= W.walk * 0.4 * Math.sin(walkPh + Math.PI);
  p.bodyRz += W.walk * 0.07 * Math.sin(walkPh);
  p.bodyRy += W.walk * 0.55 * st.walkDir;

  // held / falling: dangle, wiggle with velocity
  const sway = clamp(-st.vx * 0.012, -0.45, 0.45);
  holdSway = damp(holdSway, sway, 6, dt);
  p.bodyRz += W.hold * holdSway;
  p.legLx += W.hold * 0.25 * Math.sin(t * 7); p.legRx += W.hold * 0.25 * Math.sin(t * 7 + 2);

  // sleep: droop
  p.headRx += W.sleep * 0.34; p.headRz += W.sleep * 0.14; p.bodyRx += W.sleep * 0.08;
  p.armLz -= W.sleep * 0.1; p.armRz += W.sleep * 0.1;

  // work: type on the laptop
  const type = Math.sin(t * TAU * 5.5);
  p.headRx += W.work * 0.2;

  // sign: held in front of the chest with both paws, bobbing
  const signBob = Math.sin(t * TAU * 1.4);
  p.armLx -= W.sign * (0.3 + 0.08 * signBob); p.armRx -= W.sign * (0.3 + 0.08 * signBob);
  const waveOsc = Math.sin(t * TAU * 2.1);
  p.headRz += W.wave * 0.1 * waveOsc + W.sign * 0.06 * Math.sin(t * TAU * 0.7);

  // dance
  const dph = t * TAU * 1.6;
  p.bodyRz += W.dance * 0.16 * Math.sin(dph); p.bodyRy += W.dance * 0.35 * Math.sin(dph / 2);
  p.lift += W.dance * 0.05 * Math.abs(Math.sin(dph));
  p.headRz -= W.dance * 0.18 * Math.sin(dph);

  // eat bamboo: paw to mouth, munch
  p.headRx += W.eat * (0.06 * Math.sin(t * TAU * 3.5) - 0.05);

  // think: paw on chin, head tilt
  p.headRz += W.think * 0.2; p.headRx -= W.think * 0.12;

  // stretch / yawn
  p.headRx -= W.stretch * 0.2; p.bodyRx -= W.stretch * 0.05;

  // dizzy: wobbly head circles
  p.headRz += W.dizzy * 0.24 * Math.sin(t * TAU * 1.3); p.headRx += W.dizzy * 0.12 * Math.cos(t * TAU * 1.3); p.bodyRz += W.dizzy * 0.08 * Math.sin(t * TAU * 1.3 + 1);

  // happy: little arms up
  p.armLz += W.happy * 0.55; p.armRz -= W.happy * 0.55; p.headRz += W.happy * 0.08 * Math.sin(t * TAU);
  if (ms < st.pettingUntil) p.headRz += 0.18 * Math.sin(t * 3) ;

  // sad
  p.headRx += W.sad * 0.28; p.armLz -= W.sad * 0.08; p.armRz += W.sad * 0.08;

  // ear wiggle
  if (ms < earWiggleUntil) { p.earL = 0.35 * Math.sin(t * 30); p.earR = 0.35 * Math.sin(t * 30 + 1); }

  // ---- apply
  const sq = squash * 0.16;
  N.Panda.position.y = N.Panda.userData.rest.p.y + p.lift;
  N.Panda.scale.set(1 + sq * 0.6, (1 - sq) * (1 + breath * breathA * 0.3), 1 + sq * 0.6);
  setRot(N.Body, p.bodyRx, p.bodyRy, p.bodyRz);
  N.Body.scale.set(1, 1 + breath * breathA, 1);
  setRot(N.Head, p.headRx, p.headRy, p.headRz);
  // big arm poses are absolute targets in each arm's canonical frame (arm pointing down = 0)
  const type2 = Math.sin(t * TAU * 5.5), sway9 = Math.sin(t * 9);
  const R = { x: arms.R.rest.x + p.armRx, y: arms.R.rest.y, z: arms.R.rest.z + p.armRz };
  const L = { x: arms.L.rest.x + p.armLx, y: arms.L.rest.y, z: arms.L.rest.z + p.armLz };
  mixPose(R, { x: -1.2 - 0.1 * type2, y: 0, z: 0.28 }, W.work); mixPose(L, { x: -1.2 + 0.1 * type2, y: 0, z: -0.28 }, W.work);
  mixPose(R, { x: 0.1, y: 0, z: -1.25 - 0.15 * sway9 }, W.hold); mixPose(L, { x: 0.1, y: 0, z: 1.25 + 0.15 * Math.sin(t * 9 + 1) }, W.hold);
  mixPose(R, { x: -1.95, y: 0, z: 0.62 }, W.eat);
  mixPose(R, { x: -1.75, y: 0, z: 0.75 }, W.think);
  mixPose(R, { x: 0.1, y: 0, z: -2.9 }, W.stretch); mixPose(L, { x: 0.1, y: 0, z: 2.9 }, W.stretch);
  mixPose(R, { x: 0.2, y: 0, z: -(1.5 + 0.6 * Math.sin(dph + Math.PI)) }, W.dance); mixPose(L, { x: 0.2, y: 0, z: 1.5 + 0.6 * Math.sin(dph) }, W.dance);
  mixPose(L, { x: 0.25, y: 0, z: 2.3 + 0.38 * waveOsc }, W.wave * (1 - W.sign));
  applyArm(N.Arm_R, arms.R, R); applyArm(N.Arm_L, arms.L, L);
  setRot(N.Leg_L, p.legLx, 0, 0); setRot(N.Leg_R, p.legRx, 0, 0);
  setRot(N.Ear_L, 0, 0, p.earL); setRot(N.Ear_R, 0, 0, p.earR);
  if (N.Tail) setRot(N.Tail, 0, 0, 0.25 * Math.sin(t * 2) * (1 - W.sleep));

  // ---- face
  const dizzy = W.dizzy > 0.5, sleeping = W.sleep > 0.5;
  const happyEyes = W.happy > 0.5 || (signOn && st.sign.kind === 'done' && ms - st.sign.since < 2500) || W.dance > 0.5 || W.eat > 0.5;
  const closed = !dizzy && (sleeping || ms < st.blinkUntil || W.sad > 0.5 || ms < st.yawnUntil - 400);
  setVis('Eyes_Dizzy', dizzy);
  setVis('Eyes_Closed', closed);
  setVis('Eyes_Happy', !dizzy && !closed && happyEyes);
  setVis('Eyes_Open', !dizzy && !closed && !happyEyes);
  const talking = ms < st.talkUntil && Math.sin(t * TAU * 6) > -0.1;
  const mouthOpen = talking || ms < st.yawnUntil || W.hold > 0.5 || (W.eat > 0.5 && Math.sin(t * TAU * 3.5) > 0) || (W.happy > 0.5 && ms < st.happyUntil) || W.dance > 0.5;
  setVis('Mouth_Open', mouthOpen); setVis('Mouth_Smile', !mouthOpen);
  if (N.Mouth_Open && mouthOpen) { const k = ms < st.yawnUntil ? 1.6 : talking ? 0.7 + 0.4 * Math.abs(Math.sin(t * TAU * 6)) : 1; N.Mouth_Open.scale.set(1, k, 1); }
  const blushOn = S?.appearance?.blush !== false;
  setVis('Blush_L', blushOn); setVis('Blush_R', blushOn);
  if (blushOn && N.Blush_L) { const b = 1 + 0.25 * W.happy; N.Blush_L.scale.setScalar(b); N.Blush_R.scale.setScalar(b); }
  setVis('NightCap', W.sleep > 0.35);

  // ---- props follow the paws
  N.Panda.updateMatrixWorld(true);
  setVis('Laptop', W.work > 0.2);
  if (N.Laptop?.visible) {
    N.Laptop.position.copy(N.Laptop.userData.rest.p); N.Laptop.position.y += N.Panda.position.y - N.Panda.userData.rest.p.y;
    N.Laptop.scale.setScalar(Math.min(1, W.work * 1.2));
  }
  const socket = N.Hand_R_Socket;
  setVis('Sign', W.sign > 0.3);
  if (N.Sign?.visible) {
    // board centred in front of the chest, held by both paws
    const k = Math.min(1, W.sign * 1.3);
    N.Sign.rotation.set(0, 0, 0.05 * Math.sin(t * TAU * 0.7));
    N.Sign.scale.setScalar(k);
    _w.copy(signCenter).multiplyScalar(k).applyEuler(N.Sign.rotation);
    N.Sign.position.set(0, N.Panda.position.y + signHoldY + 0.02 * signBob, signHoldZ).sub(_w);
  }
  setVis('Bamboo', W.eat > 0.3);
  if (N.Bamboo?.visible && socket) {
    socket.getWorldPosition(_w); N.Props.worldToLocal(_w);
    N.Bamboo.position.copy(_w); N.Bamboo.rotation.set(-0.25, 0, 0.6 + 0.08 * Math.sin(t * 2));
  }
  if (shadow) {
    const air = p.lift + (st.held ? 0.4 : 0);
    shadow.visible = !st.held && !st.falling;
    shadow.scale.setScalar(clamp(1 - air * 0.8, 0.4, 1));
    shadow.material.opacity = clamp(1 - air, 0.3, 1);
  }

  updateStars(dizzy, t);
}
const lookCur = { y: 0, z: 0, x: 0 };
const DOWN = new THREE.Vector3(0, -1, 0);
const arms = { L: { rest: { x: 0, y: 0, z: 0 }, align: new THREE.Quaternion() }, R: { rest: { x: 0, y: 0, z: 0 }, align: new THREE.Quaternion() } };
let standLift = 0.08, signCenter = new THREE.Vector3(0, 0.25, 0), signHoldY = 0.27, signHoldZ = 0.34;
const _q = new THREE.Quaternion(), _e = new THREE.Euler();
function mixPose(a, b, w) { if (w <= 0.001) return; a.x += (b.x - a.x) * w; a.y += (b.y - a.y) * w; a.z += (b.z - a.z) * w; }
function applyArm(arm, info, e) { if (!arm) return; _e.set(e.x, e.y, e.z, 'XYZ'); arm.quaternion.setFromEuler(_e).multiply(info.align); }

/** Measure the model: arm rest directions, how far the legs reach, where to hold the sign. */
function calibrate() {
  const sock = N.Hand_R_Socket?.userData.rest.p;
  for (const side of ['L', 'R']) {
    const arm = N[`Arm_${side}`]; if (!arm) continue;
    const local = sock ? new THREE.Vector3(side === 'R' ? sock.x : -sock.x, sock.y, sock.z) : DOWN.clone();
    local.normalize();
    arms[side].align.setFromUnitVectors(local, DOWN);
    const dirParent = local.clone().applyQuaternion(new THREE.Quaternion().setFromEuler(arm.userData.rest.r));
    const e = new THREE.Euler().setFromQuaternion(new THREE.Quaternion().setFromUnitVectors(DOWN, dirParent), 'XYZ');
    arms[side].rest = { x: e.x, y: e.y, z: e.z };
  }
  if (N.Leg_L) {
    const inv = new THREE.Matrix4().copy(N.Leg_L.matrixWorld).invert();
    let reach = 0;
    N.Leg_L.traverse(o => { if (!o.isMesh || o.userData.isOutline) return; o.geometry.computeBoundingBox(); const b = o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld).applyMatrix4(inv); reach = Math.max(reach, b.max.length(), b.min.length(), Math.abs(b.max.z), Math.abs(b.min.y)); });
    const pivotY = N.Leg_L.getWorldPosition(new THREE.Vector3()).y - N.Panda.position.y;
    standLift = Math.max(0.03, Math.min(0.3, reach * 0.92 - pivotY));
  }
  if (N.Sign_FaceMesh && N.Sign) {
    const g = N.Sign_FaceMesh.geometry; g.computeBoundingBox();
    const toSign = new THREE.Matrix4().copy(N.Sign.matrixWorld).invert().multiply(N.Sign_FaceMesh.matrixWorld);
    signCenter = g.boundingBox.getCenter(new THREE.Vector3()).applyMatrix4(toSign);
    const fh = g.boundingBox.max.y - g.boundingBox.min.y;
    // in front of the paws/legs, bottom edge just above the feet
    let front = 0.3; if (N.Leg_L) { const b = new THREE.Box3().setFromObject(N.Leg_L); front = b.max.z; }
    signHoldZ = front + 0.04; signHoldY = Math.max(0.2, fh / 2 + 0.07);
  }
}
let holdSway = 0, earWiggleUntil = 0;

// ---------------------------------------------------------------------------------------------
// life: timers that decide what Pofuduk does on its own
// ---------------------------------------------------------------------------------------------
function activityScale() { return { calm: 1.8, normal: 1, playful: 0.45 }[S?.behavior?.activity] || 1; }
function lifeTick() {
  if (paused) return;
  const ms = now();
  if (!N || st.held || st.falling) return;
  // sleep
  const b = S?.behavior || {};
  const hour = new Date().getHours();
  const night = b.nightSleep && (hour >= 23 || hour < 7);
  const after = (night ? 2 : (b.sleepAfterMin ?? 10)) * 60000;
  if (!st.sleeping && b.sleepAfterMin !== 0 && st.status === 'idle' && !st.sign && !st.walking && !st.action && ms - st.lastInteraction > after) goSleep();
  if (st.sleeping) {
    if (ms > st.nextZ) { zzz(); st.nextZ = ms + 1700; }
    if (Math.random() < 0.012) sounds.play('snore');
    return;
  }
  // sign: wave it again now and then, put it down eventually
  if (st.sign) {
    if (ms > st.sign.until) dismissSign(false);
    else if (Math.random() < 0.04 && st.sign.kind !== 'error') hop.v = Math.max(hop.v, 1.2);
    return;
  }
  if (st.status !== 'idle' || st.action || st.walking) return;
  const k = activityScale();
  if (b.wander && ms > st.nextWander) { st.nextWander = ms + rand(30000, 80000) * k; requestWalk(false); return; }
  if (ms > st.nextIdle) {
    st.nextIdle = ms + rand(25000, 60000) * k;
    const options = ['wave', 'eat', 'stretch', 'ears', 'look', 'hop'];
    if (S?.behavior?.activity === 'playful') options.push('dance', 'spin', 'jump');
    const a = pick(options);
    if (a === 'ears') { earWiggleUntil = ms + 700; }
    else if (a === 'look') { st.look = { y: rand(-0.5, 0.5), z: rand(-0.2, 0.2), x: -0.1 }; }
    else if (a === 'hop') { hop.v = 1.4; }
    else if (a === 'stretch') { startAction('stretch', 1600); st.yawnUntil = ms + 1400; sounds.play('yawn'); }
    else doAction(a);
  }
}

// ---------------------------------------------------------------------------------------------
// pointer: drag, shake, click, double-click, pet, context menu
// ---------------------------------------------------------------------------------------------
const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();
function hitPanda(cx, cy) {
  if (!N) return null;
  ndc.set(cx / window.innerWidth * 2 - 1, -(cy / window.innerHeight) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  const targets = [N.Panda]; if (N.Sign?.visible) targets.push(N.Sign);
  const hits = raycaster.intersectObjects(targets, true).filter(h => !h.object.userData.isOutline && isShown(h.object));
  if (!hits.length) return null;
  let o = hits[0].object, part = 'body';
  while (o) { if (o.name === 'Head') { part = 'head'; break; } if (o.name === 'Sign') { part = 'sign'; break; } o = o.parent; }
  return part;
}
function isShown(o) { while (o) { if (!o.visible) return false; o = o.parent; } return true; }

let press = null, moveInFlight = false, pendingMove = null;
const samples = [];
let clicks = [];
let pet = { dist: 0, since: 0, lastX: 0, lastY: 0, over: false };

function sendMove() {
  if (moveInFlight || !pendingMove) return;
  const [x, y] = pendingMove; pendingMove = null; moveInFlight = true;
  api.invoke('pet:drag-move', x, y).finally(() => { moveInFlight = false; sendMove(); });
}

canvas.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  const part = hitPanda(e.clientX, e.clientY);
  if (!part) return;
  canvas.setPointerCapture(e.pointerId);
  press = { sx: e.screenX, sy: e.screenY, cx: e.clientX, cy: e.clientY, t: now(), dragging: false, part };
  samples.length = 0; shake.flips.length = 0; shake.x.leg = shake.y.leg = 0;
  interacted();
});

canvas.addEventListener('pointermove', (e) => {
  if (press && (e.buttons & 1)) {
    if (!press.dragging && Math.hypot(e.screenX - press.sx, e.screenY - press.sy) > 5) {
      press.dragging = true; st.held = true; st.falling = false;
      if (st.walking) api.invoke('pet:stop-walk');
      api.invoke('pet:drag-start', press.cx, press.cy);
      canvas.classList.add('dragging');
      sounds.play('squeak');
    }
    if (press.dragging) {
      pendingMove = [e.screenX, e.screenY]; sendMove();
      const t = now();
      samples.push({ t, x: e.screenX, y: e.screenY });
      while (samples.length && t - samples[0].t > 120) samples.shift();
      if (samples.length > 1) {
        const a = samples[0], b = samples[samples.length - 1], dt = Math.max(1, b.t - a.t);
        st.vx = (b.x - a.x) / dt * 16;
        const p = samples[samples.length - 2];
        detectShake(t, b.x - p.x, b.y - p.y);
      }
    }
    return;
  }
  // hover & petting
  const part = hitPanda(e.clientX, e.clientY);
  canvas.classList.toggle('over', !!part);
  if (part === 'head' && !st.sleeping) {
    const t = now();
    if (!pet.over || t - pet.since > 1600) { pet = { dist: 0, since: t, lastX: e.screenX, lastY: e.screenY, over: true }; return; }
    pet.dist += Math.hypot(e.screenX - pet.lastX, e.screenY - pet.lastY); pet.lastX = e.screenX; pet.lastY = e.screenY;
    if (pet.dist > 180) {
      if (now() > st.pettingUntil) { sounds.play(Math.random() < 0.5 ? 'purr' : 'squeak'); }
      st.pettingUntil = now() + 1400; pet.dist = 0; pet.since = t; st.lastInteraction = t;
      if (t > st.nextHeart) { heart(); st.nextHeart = t + 380; }
    }
  } else pet.over = false;
});

// A shake = the drag direction flipping several times quickly, each stroke long enough.
const shake = { x: { dir: 0, leg: 0 }, y: { dir: 0, leg: 0 }, flips: [] };
function detectShake(t, dx, dy) {
  const [need, minLeg] = { low: [6, 60], normal: [4, 35], high: [3, 22] }[S?.behavior?.shakeSensitivity] || [4, 35];
  for (const [axis, dv] of [['x', dx], ['y', dy]]) {
    const d = Math.sign(dv); if (!d) continue;
    const a = shake[axis];
    if (d === a.dir) a.leg += Math.abs(dv);
    else { if (a.leg >= minLeg) shake.flips.push(t); a.dir = d; a.leg = Math.abs(dv); }
  }
  while (shake.flips.length && t - shake.flips[0] > 1300) shake.flips.shift();
  if (shake.flips.length >= need) {
    if (now() > st.dizzyUntil) sounds.play('dizzy');
    st.dizzyUntil = now() + 4200; shake.flips.length = 0;
  }
}

function release(e) {
  if (!press) return;
  const p = press; press = null;
  canvas.classList.remove('dragging');
  try { canvas.releasePointerCapture(e.pointerId); } catch {}
  if (p.dragging) {
    st.held = false;
    if (S?.behavior?.gravity) st.falling = true;
    api.invoke('pet:drag-end', clamp(st.vx, -40, 40));
    st.vx = 0;
    if (now() < st.dizzyUntil) say(pick(['Başım dönüyoor…', 'Dünya dönüyor mu?', 'Hiii… her yer dönüyor!']), 2600);
    return;
  }
  onClick(p.part);
}
canvas.addEventListener('pointerup', release);
canvas.addEventListener('pointercancel', release);
canvas.addEventListener('contextmenu', (e) => { e.preventDefault(); if (hitPanda(e.clientX, e.clientY)) { interacted(); api.invoke('pet:menu'); } });
canvas.addEventListener('dblclick', (e) => { if (hitPanda(e.clientX, e.clientY)) api.invoke('pet:open-chat'); });
canvas.addEventListener('pointerleave', () => { canvas.classList.remove('over'); pet.over = false; });

function onClick(part) {
  const t = now();
  clicks = clicks.filter(c => t - c < 2500); clicks.push(t);
  if (st.sign) { dismissSign(true); return; }
  if (st.sleeping) return; // interacted() already woke it up
  if (clicks.length >= 7) { clicks = []; st.dizzyUntil = t + 3000; sounds.play('dizzy'); say('Çok gıdıklandım!', 2200); return; }
  if (part === 'head') { earWiggleUntil = t + 600; }
  const r = Math.random();
  if (r < 0.45) { happy(1000); sounds.play('giggle'); }
  else if (r < 0.7) { earWiggleUntil = t + 700; sounds.play('boop'); st.happyUntil = t + 700; }
  else if (r < 0.85) { doAction('wave'); }
  else { happy(900); sounds.play('squeak'); if (Math.random() < 0.5) say(pick(['Hı?', 'Selam!', 'Bambu var mı?', 'Hihi', 'Buradayım!']), 1800); }
}

// ---------------------------------------------------------------------------------------------
// messages from the main process
// ---------------------------------------------------------------------------------------------
api.on('pet:command', (m) => {
  if (!m || typeof m !== 'object') return;
  switch (m.type) {
    case 'pause': {
      paused = !!m.on; clearTimeout(loopTimer);
      if (!paused) { last = now(); st.lastInteraction = now(); schedule(); }
      break;
    }
    case 'status': {
      const prev = st.status; st.status = m.status;
      if (m.status !== 'idle') { wake(false); if (st.walking) api.invoke('pet:stop-walk'); }
      if (m.status === 'waiting' && prev !== 'waiting') mark('?');
      st.lastInteraction = now();
      break;
    }
    case 'talking': st.talkUntil = now() + 380; break;
    case 'celebrate': st.status = 'idle'; celebrate(m); break;
    case 'react': if (m.kind === 'happy') { happy(1300); sounds.play('giggle'); } else { st.sadUntil = now() + 2000; } break;
    case 'sound': sounds.play(m.name, { force: !!m.force }); break;
    case 'action': doAction(m.action); break;
    case 'say': say(m.text); break;
    case 'make-icon': makeIcon(); break;
  }
});
api.on('pet:event', (m) => {
  if (m.type === 'walk') {
    st.walking = !!m.walking; if (m.dir) st.walkDir = m.dir;
  } else if (m.type === 'land') {
    st.falling = false;
    if (m.hard) { squash = 1; sounds.play('land'); }
  }
});
api.on('settings:changed', (s) => applySettings(s));

function makeIcon() {
  if (!N) return;
  const size = 256;
  const r = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
  r.setSize(size, size, false); r.setClearColor(0x000000, 0);
  const cam = new THREE.PerspectiveCamera(22, 1, 0.1, 50);
  const head = new THREE.Vector3(); N.Head.getWorldPosition(head); head.y += 0.2;
  cam.position.set(head.x, head.y + 0.02, head.z + 2.05); cam.lookAt(head);
  const hidden = [shadow, N.Props].filter(Boolean).map(o => [o, o.visible]);
  hidden.forEach(([o]) => { o.visible = false; });
  r.render(scene, cam);
  hidden.forEach(([o, v]) => { o.visible = v; });
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d');
  g.fillStyle = '#e6f5e4'; g.beginPath(); g.arc(size / 2, size / 2, size / 2 - 4, 0, Math.PI * 2); g.fill();
  g.save(); g.beginPath(); g.arc(size / 2, size / 2, size / 2 - 4, 0, Math.PI * 2); g.clip();
  g.drawImage(r.domElement, 0, 6); g.restore();
  api.invoke('pet:icon', c.toDataURL('image/png'));
  r.dispose(); r.forceContextLoss();
}

async function applySettings(s) {
  const prevAcc = S?.appearance?.accessory;
  S = s; sounds.setSettings(s);
  if (outlineMat) outlineMat.visible = s.appearance.outline !== false;
  if (N && prevAcc !== s.appearance.accessory) applyAccessory(s.appearance.accessory);
  if (s.sounds.taskDone === 'custom' && s.sounds.customTaskDoneFile) {
    const bytes = await api.invoke('sound:custom');
    if (bytes && !bytes.error) sounds.loadCustom(bytes, s.sounds.customTaskDoneFile);
  }
}

// ---------------------------------------------------------------------------------------------
// main loop
// ---------------------------------------------------------------------------------------------
let last = now(), loopTimer = null, frames = 0, paused = false;
function frame() {
  const t = now(); const dt = Math.min(0.1, (t - last) / 1000); last = t;
  animate(dt);
  renderer.render(scene, camera);
  if (live.length) updateParticles();
  if (bubbleVisible) positionBubble();
  updateShape(false);
  frames++;
  schedule();
}
function schedule() {
  if (paused) return;
  const [active, idle, sleep] = settingsFps();
  const fps = isActive() ? active : st.sleeping ? sleep : idle;
  clearTimeout(loopTimer);
  loopTimer = setTimeout(() => requestAnimationFrame(frame), Math.max(0, 1000 / fps - 4));
}
function positionBubble() {
  const sr = null;
  const head = headTopPx();
  const anchorY = head.y - 8;
  bubbleEl.style.bottom = `${Math.max(4, window.innerHeight - anchorY + 8)}px`;
  const b = bubbleEl.getBoundingClientRect();
  const tail = clamp((sr ? sr.x + sr.width / 2 : head.x) - b.x, 18, b.width - 18);
  bubbleEl.style.setProperty('--tail', `${tail}px`);
}

async function start() {
  const state = await api.invoke('app:state');
  S = state.settings; sounds.setSettings(S);
  setupRenderer(S.appearance.quality);
  const loaded = await loadPanda({ outline: true });
  root = loaded.root; N = loaded.nodes; outlineMat = loaded.outlineMat;
  outlineMat.visible = S.appearance.outline !== false;
  scene.add(root);
  shadow = makeShadow(); scene.add(shadow);
  root.updateMatrixWorld(true);
  // generous local boxes for the click shape (limbs move, so pad them)
  pandaBox = new THREE.Box3();
  N.Panda.traverse(o => { if (o.isMesh && !o.userData.isOutline && isShown(o)) { o.geometry.computeBoundingBox(); const b = o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld); pandaBox.union(b); } });
  const inv = new THREE.Matrix4().copy(N.Panda.matrixWorld).invert();
  pandaBox.applyMatrix4(inv).expandByVector(new THREE.Vector3(0.1, 0.06, 0.05));
  if (N.Sign) {
    signBox = new THREE.Box3();
    N.Sign.traverse(o => { if (o.isMesh && !o.userData.isOutline) { o.geometry.computeBoundingBox(); const b = o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld); signBox.union(b); } });
    signBox.applyMatrix4(new THREE.Matrix4().copy(N.Sign.matrixWorld).invert()).expandByScalar(0.02);
  }
  calibrate();
  signTex = new SignTexture(N.Sign_FaceMesh);
  await document.fonts.load('900 40px Nunito').catch(() => {});
  applyAccessory(S.appearance.accessory);
  if (S.sounds.taskDone === 'custom') applySettings(S);
  document.body.dataset.model = loaded.source;
  frame();
  updateShape(true);
  setInterval(lifeTick, 1000);
  setTimeout(() => { if (!st.sleeping) { say(pick(['Merhaba! Ben ' + S.general.name + ' 🐼', 'Selam! Buradayım 🎋', 'Pofi geldi!']), 3200); happy(1200); } }, 900);
  if (state.busy) st.status = 'working';
  window.__pofuduk = { st, doAction, celebrate, say, sounds, frames: () => frames, source: loaded.source };
}

document.addEventListener('visibilitychange', () => { if (!document.hidden) { last = now(); schedule(); } else clearTimeout(loopTimer); });
start().catch((e) => console.error('pet start failed', e));
