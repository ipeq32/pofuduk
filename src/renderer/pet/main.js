// Pofuduk's body: renders the panda, animates it procedurally and runs its little life
// (blinking, wandering, sleeping, reacting to clicks, shakes, pets and finished tasks).
import * as THREE from 'app://pofuduk/vendor/three/three.module.js';
import { loadPanda, SignTexture } from './model.js';
import { Wardrobe } from './accessories.js';
import { Sounds } from '../shared/sounds.js';
import { spriteMarkup, pose as spritePose, SIZE as SPRITE_SIZE } from './visitors.js';
import { isDue, sleepFor, refreshPeriod } from './pacing.js';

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
// Window layout (keep in sync with src/main/windows.js): the panda is drawn in the body rect
// only; the margins hold the bubble and particles. The ground line sits GROUND px above the
// bottom of the body so paws and props in front of it are not cut off.
const BODY_W = 310, BODY_H = 380, PAD_X = 100, PAD_T = 70, GROUND = 46;
const VIEW_H = 2.0, VIEW_BOTTOM = -GROUND / BODY_H * VIEW_H, FOV = 22;
const L = { x: PAD_X, y: PAD_T, w: BODY_W, h: BODY_H };   // body rect in window px
const VP = { l: 0, t: 0, r: 9999, b: 9999, ledge: false, seat: null };  // on-screen part of the window; seat: panel | window | null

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
  const k = window.innerWidth / (BODY_W + 2 * PAD_X);
  Object.assign(L, { x: Math.round(PAD_X * k), y: Math.round(PAD_T * k), w: Math.round(BODY_W * k), h: Math.round(BODY_H * k) });
  Object.assign(canvas.style, { left: `${L.x}px`, top: `${L.y}px`, width: `${L.w}px`, height: `${L.h}px` });
  renderer.setSize(L.w, L.h, false);
  camera.aspect = L.w / L.h; camera.updateProjectionMatrix();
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

// ---- accessories (accessories.js): head, face and neck items ------------------------------------
let wardrobe = null, wearReach = null;
function applyAccessory() { if (wardrobe?.apply(S.appearance)) shapeMeshes = null; }   // re-collect for the window shape

// ---------------------------------------------------------------------------------------------
// state
// ---------------------------------------------------------------------------------------------
const st = {
  status: 'idle',            // from main: idle | working | waiting
  sleeping: false, sleepSince: 0,
  walking: false, walkDir: 1,
  held: false, falling: false, vx: 0,
  dizzyUntil: 0, happyUntil: 0, sadUntil: 0, talkUntil: 0, blinkUntil: 0, pettingUntil: 0, yawnUntil: 0,
  squishUntil: 0, squeezing: false, bellyUntil: 0, tickleUntil: 0, earTug: 0,   // being touched (touch())
  hang: null,                // climbing a window: hanging from its edge { since, pullAt, pullMs, nextPuff }
  action: null,              // { name, start, dur }
  sign: null,                // { kind, since, until }
  ledge: null,               // sitting on the taskbar's edge, legs dangling: { since, until, ph, amp, rate }
  lastInteraction: now(),
  nextBlink: now() + 2000, nextLook: now() + 3000, nextIdle: now() + 20000, nextWander: now() + 15000, nextZ: 0, nextHeart: 0,
  nextVisit: now() + 120000, seatLeaveAt: Infinity,  // jumping onto other windows
  nextVisitor: now() + rand(120000, 240000),        // a bird, a butterfly, snow (visitor())
  catch: null,               // reaching for a bird: { bird, ok, done, held }
  look: { y: 0, z: 0, x: 0 },
};
const W = { walk: 0, hold: 0, sleep: 0, work: 0, sign: 0, wave: 0, dance: 0, eat: 0, tea: 0, think: 0, stretch: 0, dizzy: 0, happy: 0, sad: 0, ledge: 0,
  squish: 0, belly: 0, tickle: 0, five: 0, hang: 0, reach: 0, cradle: 0, peek: 0, snow: 0, sneeze: 0 };
const hop = { y: 0, v: 0 };
let squash = 0, spinAngle = 0, spinVel = 0;

function interacted() { st.lastInteraction = now(); if (st.sleeping) wake(true); }

function settingsFps() {
  const q = S?.appearance?.quality || 'balanced';
  // [moving, idle, asleep, resting: idle with only the breathing going on, playing: the ball or a
  // bird on screen (fast small things look choppy at 30 fps)]
  return { saver: [20, 10, 5, 5, 30], balanced: [30, 15, 8, 8, 60], smooth: [60, 30, 12, 15, 60] }[q] || [30, 15, 8, 8, 60];
}
// fast small things on screen: the ball, a bird (a butterfly flutters slowly; Ce-ee has no sprite)
function fastSprites() {
  for (const p of live) if (p.sprite === 'ball' || p.sprite === 'bird') return true;
  return false;
}
/** Idle and settled: the head has turned to where it looks, no blink, the ears are still. */
function isResting(t) {
  if (st.sign || st.ledge || st.sleeping || t < st.blinkUntil || t < earWiggleUntil || Math.abs(earSpring.v) > 0.02) return false;
  for (const k of ['y', 'z', 'x']) if (Math.abs(lookCur[k] - st.look[k]) > 0.004) return false;
  return true;
}
function isActive() {
  const t = now();
  return st.held || st.falling || st.walking || st.action || game || !!press?.squeezeAt || (st.sign && t - st.sign.since < 4000) || t < st.dizzyUntil || t < st.happyUntil || t < st.talkUntil ||
    t < st.pettingUntil || t < st.yawnUntil || t < st.squishUntil || st.squeezing || t < st.bellyUntil || t < st.tickleUntil || Math.abs(hop.v) > 0.01 || hop.y > 0.001 || squash > 0.01 || st.status !== 'idle' ||
    (live.length > 0 && !st.sleeping) || Object.values(W).some(w => w > 0.02 && w < 0.98);
}

function startAction(name, dur) {
  wakeLoop();
  if (['dance', 'jump', 'spin', 'stretch'].includes(name)) endLedge();
  st.action = { name, start: now(), dur };
  if (name === 'spin') { spinVel = TAU * 1.6; sounds.play('whoosh'); }
  if (name === 'jump') { hopUp(2.4); sounds.play('whoosh'); }
  if (name === 'dance') { musicNotes(dur); }
  if (name === 'eat') st.eat = { bites: 0, lfT: 1, lf: 1, said: false, nextCrumb: 0, R: null, L: null };
  if (name === 'tea') st.tea = { sips: 0, level: 1, levelT: 1, blown: 0, said: false, nextSteam: 0, grow: 0, tilt: 0, pos: null, R: null, L: null };
}

function doAction(name) {
  interacted();
  switch (name) {
    case 'wave': startAction('wave', 2200); sounds.play('giggle'); break;
    case 'dance': startAction('dance', 4200); break;
    case 'jump': startAction('jump', 900); break;
    case 'spin': startAction('spin', 1300); break;
    case 'eat': startAction('eat', EAT.dur); break;
    case 'tea': startAction('tea', TEA.dur); break;
    case 'think': startAction('think', 2800); say('Hmm…', 2200); break;
    case 'stretch': startAction('stretch', 1800); break;
    case 'celebrate': celebrate({ kind: 'done', text: 'Yaşasın!', title: '', sound: true, hold: 6000 }); break;   // a cheer, not a notice: puts the sign down by itself
    case 'game:ball': case 'game:birds': case 'game:peek': startGame(name.slice(5)); break;
    case 'visit:bird': case 'visit:butterfly': case 'visit:snow': if (!visitor(name.slice(6))) say('Şu an olmaz, biraz meşgulüm 🙂', 1800); break;
    case 'sleep': goSleep(); break;
    case 'wake': wake(true); break;
    case 'walk': requestWalk(true); break;
    case 'sit':
      if (VP.ledge) sitOnLedge(rand(45000, 90000), true);
      else api.invoke('pet:visit', true).then((ok) => { if (!ok) say(pick(['Burada oturacak bir kenar yok, beni bir pencerenin ya da panelin üstüne bırakır mısın? 🙂', 'Oturacak bir kenar bulamadım!']), 3200); });
      break;
    default: break;
  }
}

function happy(ms = 1200, jump = true) {
  st.happyUntil = Math.max(st.happyUntil, now() + ms);
  if (jump && hop.y < 0.01) hop.v = 1.5;
}

// Sit on the top edge of the bottom panel and dangle the legs over it for a while.
function sitOnLedge(ms = rand(20000, 50000), chatty = false) {
  if (!VP.ledge || st.held || st.falling || st.walking || st.sign) return false;
  if (st.action && ['dance', 'jump', 'spin', 'stretch'].includes(st.action.name)) return false;
  const t = now();
  st.ledge = { since: t, until: t + ms, ph: 0, amp: 0.3, rate: 0.9, nextMood: t + rand(2500, 5000) };
  const lines = VP.seat === 'window'
    ? ['Buradan her şey görünüyor 🎵', 'Bu pencere tam oturmalık!', 'Sen çalış, ben buradan izlerim.', 'Hihi, ayaklarım havada!']
    : ['Buradan manzara harika 🎵', 'Biraz ayak sallayayım…', 'Panel tam oturmalık!', 'Hihi, ayaklarım havada!'];
  if (chatty || Math.random() < 0.3) setTimeout(() => { if (st.ledge && !st.sleeping) say(pick(lines), 2600); }, 900);
  return true;
}
function endLedge() { st.ledge = null; }

function goSleep() {
  if (st.sleeping || st.status !== 'idle' || st.sign) return;
  if (st.walking) api.invoke('pet:stop-walk');
  st.yawnUntil = now() + 1600; startAction('stretch', 1600); sounds.play('yawn');
  setTimeout(() => { if (st.status === 'idle' && !st.held) { st.sleeping = true; st.sleepSince = now(); } }, 1500);
}
function wake(startled = false) {
  if (!st.sleeping) return;
  st.sleeping = false; st.lastInteraction = now();
  if (st.ledge) st.ledge.until = Math.max(st.ledge.until, now() + 8000);
  if (startled) { hop.v = 1.8; sounds.play('pop'); mark('!'); }
}

function requestWalk(explicit = false) {
  if (st.held || st.sleeping || st.walking || st.status !== 'idle' || st.sign) return;
  const sx = window.screenX, aw = screen.availWidth, al = screen.availLeft ?? 0;
  const rel = (sx - al) / Math.max(1, aw - window.innerWidth);
  const dir = rel < 0.2 ? 1 : rel > 0.8 ? -1 : (Math.random() < 0.5 ? -1 : 1);
  api.invoke('pet:walk', dir, rand(140, 520), explicit);
}

// kind: done (own task) | agent (another AI finished) | error | reminder | approval | warn
function celebrate({ kind = 'done', text = 'Bitti!', title = '', say: line = '', sound = true, hold }) {
  wake(false);
  if (st.walking) api.invoke('pet:stop-walk');
  st.action = null; endLedge();
  const colors = { done: '#4a9b51', agent: '#2f8f83', error: '#d94a5f', reminder: '#e08a1e', approval: '#5a7fdc', warn: '#e0702a' };
  signTex?.draw({ text, sub: title, color: colors[kind] || colors.done, emoji: '' });
  hold ??= kind === 'approval' ? 10 * 60000 : kind === 'error' ? 3 * 60000 : 4 * 60000;
  st.sign = { kind, since: now(), until: now() + hold };
  if (kind === 'done' || kind === 'reminder' || kind === 'agent') { happy(1800); setTimeout(() => hopUp(1.6), 420); }
  if (kind === 'error') st.sadUntil = now() + 2500;
  if (kind === 'warn') { st.sadUntil = now() + 1600; mark('!'); }
  const snd = { done: 'taskDone', agent: 'taskDone', error: 'error', reminder: 'reminder', approval: 'approval', warn: 'reminder' }[kind];
  if (sound) sounds.play(typeof sound === 'string' ? sound : snd);
  if (kind === 'done') setTimeout(() => confetti(), 250);
  if (kind === 'agent') setTimeout(() => confetti(16), 250);
  if (line) setTimeout(() => say(line, 9000), 900);
  needShape = true;
}
// Something the watchers noticed (main/watch): AI usage limits, another AI agent finishing,
// system health, or just a word now and then. Small things never wake or interrupt the panda.
function notice(m) {
  const text = String(m.text || '');
  const minor = m.level === 'info' || m.level === 'good';
  if (minor && !m.force && (st.sleeping || st.held || st.sign || (m.chatter && st.status !== 'idle') || paused)) return;
  if (st.sleeping) wake(m.level === 'crit');
  const busy = !!st.sign || st.status !== 'idle' || st.held;   // keep its own task's sign/laptop
  switch (m.level) {
    case 'done':
      if (m.style !== 'bubble' && m.sign && !busy) celebrate({ kind: ['error', 'approval'].includes(m.sign.kind) ? m.sign.kind : 'agent', text: m.sign.text, title: m.sign.sub, say: text, sound: !!m.sound, hold: 2 * 60000 });
      else { happy(1500); hopUp(1.3); say(text, 9000); if (m.sound) sounds.play(m.sound); }
      break;
    case 'crit':
      if (m.sign && !busy) celebrate({ kind: 'warn', text: m.sign.text, title: m.sign.sub, say: text, sound: m.sound || false, hold: 3 * 60000 });
      else { mark('!'); st.sadUntil = now() + 1800; say(text, 10000); if (m.sound) sounds.play(m.sound); }
      break;
    case 'warn':
      mark('!'); st.sadUntil = now() + 1200;
      if (!st.action && st.status === 'idle' && !st.sign) startAction('think', 2600);
      say(text, 10000); if (m.sound) sounds.play(m.sound);
      break;
    case 'good':
      happy(1800); hopUp(1.4); say(text, 7000); if (m.sound) sounds.play(m.sound);
      break;
    default: {
      say(text, 7000);
      const g = Math.random();
      if (g < 0.35) earWiggleUntil = now() + 700;
      else if (g < 0.55 && !st.action && !st.ledge) startAction('wave', 1800);
      else st.look = { y: rand(-0.25, 0.25), z: rand(-0.12, 0.12), x: -0.05 };
      if (m.sound && !m.chatter) sounds.play(m.sound);
    }
  }
  st.lastInteraction = now();
}

function dismissSign(openChat) {
  if (!st.sign) return;
  const kind = st.sign.kind;
  st.sign = null; needShape = true;
  if (openChat && !['reminder', 'agent', 'warn'].includes(kind)) api.invoke('pet:open-chat');
  happy(800, false);
}

// ---------------------------------------------------------------------------------------------
// bubble & particles
// ---------------------------------------------------------------------------------------------
let bubbleVisible = false, bubbleTimer = null, particles = 0, bubblePages = [], bubbleKey = '';
let bubbleBox = { x: 0, y: 0, width: 0, height: 0 };   // where positionBubble() put it, unscaled
// Long text is shown page by page (sentence chunks) instead of being cut off.
function paginate(text, max = 120) {
  const parts = text.replace(/\s+/g, ' ').match(/[^.!?…]+[.!?…]+["')\]]*\s*|[^.!?…]+$/g) || [text];
  const pages = [];
  for (let part of parts) {
    part = part.trim(); if (!part) continue;
    while (part.length > max) { // a very long sentence: break at a word boundary
      let cut = part.lastIndexOf(' ', max); if (cut < max * 0.5) cut = max;
      pages.push(part.slice(0, cut).trim() + '…'); part = part.slice(cut).trim();
    }
    const last = pages[pages.length - 1];
    if (last && !last.endsWith('…') && last.length + part.length + 1 <= max) pages[pages.length - 1] = last + ' ' + part;
    else pages.push(part);
  }
  if (pages.length > 4) { pages.length = 4; pages[3] = pages[3].replace(/[.!?…]*$/, '') + ' … (devamı sohbette)'; }
  return pages;
}
function say(text, ms) {
  text = String(text || '').trim();
  if (!text) return;
  const pages = paginate(text);
  bubblePages = pages.slice(1);
  showPage(pages[0], pages.length === 1 ? ms : undefined);
}
function showPage(text, ms) {
  const t = bubbleEl.querySelector('.text');
  t.textContent = text;
  bubbleEl.hidden = false; bubbleVisible = true; inputDirty = true;
  bubbleEl.classList.remove('show'); void bubbleEl.offsetWidth; bubbleEl.classList.add('show');
  bubbleKey = ''; positionBubble();
  const dur = ms ?? clamp(1500 + text.length * 55, 2400, 9000);
  clearTimeout(bubbleTimer);
  bubbleTimer = setTimeout(() => {
    if (bubblePages.length) { showPage(bubblePages.shift()); return; }
    bubbleEl.hidden = true; bubbleVisible = false; needShape = true; inputDirty = true;
  }, dur);
  if (S?.voice?.tts !== 'off') { const ms2 = sounds.babble(text); st.talkUntil = now() + Math.min(ms2, 4000); }
  needShape = true; wakeLoop();                                   // the window shape must take the bubble in now
}

// DOM particles animated by our own frame loop (not CSS/WAAPI, which would tick at the
// monitor's refresh rate and keep the CPU busy even while the panda sleeps at a few fps).
// Two kinds: keyframed (z, hearts, notes...) and physical (confetti, crumbs: gravity, drag,
// a bounce on the ground). pbox tracks where they are, for the window shape.
const live = [];
const pbox = { x0: 0, y0: 0, x1: 0, y1: 0 };
const easeOut = (k) => 1 - (1 - k) * (1 - k);
function particle(cls, text, frames, dur, { delay = 0, color } = {}) {
  const el = document.createElement('div');
  el.className = `p ${cls}`; if (text) el.textContent = text; if (color) el.style.background = color;
  el.style.opacity = '0';
  fx.appendChild(el); particles++; needShape = true;
  live.push({ el, frames: frames.map((f, i) => ({ s: 1, o: 1, r: 0, offset: i / (frames.length - 1), ...f })), t0: now() + delay, dur });
  return el;
}
function physParticle(cls, { x, y, vx, vy, g = 900, drag = 0.6, vr = 0, r = 0, life = 1400, delay = 0, color, flutter = 0, w, h, text }) {
  const el = document.createElement('div');
  el.className = `p ${cls}`; if (text) el.textContent = text;
  if (color) el.style.background = color;
  if (w) el.style.width = `${w}px`; if (h) el.style.height = `${h}px`;
  el.style.opacity = '0';
  fx.appendChild(el); particles++; needShape = true;
  live.push({ el, phys: true, x, y, vx, vy, g, drag, vr, r, life, flutter, t0: now() + delay, last: now() + delay, seed: Math.random() * 10 });
  return el;
}
function groundPx() { return L.y + L.h * (1 - GROUND / BODY_H); }
function updateParticles() {
  const t = now(), ground = groundPx();
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = live.length - 1; i >= 0; i--) {
    const p = live[i];
    if (p.sprite) {
      const dt = Math.min(0.05, (t - p.last) / 1000); p.last = t;
      if (!p.done) p.step(p, t, dt);
      if (p.done) { p.el.remove(); live.splice(i, 1); particles--; if (!particles) needShape = true; continue; }
      spritePose(p.el, p.sprite, p.ph);
      p.el.style.transform = `translate(${(p.x - p.w / 2).toFixed(1)}px, ${(p.y - p.h / 2).toFixed(1)}px) rotate(${p.rot.toFixed(1)}deg) scale(${(p.sc * p.flip).toFixed(3)}, ${p.sc.toFixed(3)})`;
      p.el.style.opacity = '1';
      // a visitor reserves its whole lane, so the window shape does not chase it frame by frame
      const b = p.lane || { x0: p.x - p.w * p.sc / 2, y0: p.y - p.h * p.sc / 2, x1: p.x + p.w * p.sc / 2, y1: p.y + p.h * p.sc / 2 };
      x0 = Math.min(x0, b.x0); y0 = Math.min(y0, b.y0); x1 = Math.max(x1, b.x1); y1 = Math.max(y1, b.y1);
      continue;
    }
    if (p.phys) {
      const age = t - p.t0;
      if (age < 0) continue;
      if (age >= p.life) { p.el.remove(); live.splice(i, 1); particles--; if (!particles) needShape = true; continue; }
      const dt = Math.min(0.05, (t - p.last) / 1000); p.last = t;
      p.vy += p.g * dt; p.vx *= Math.exp(-p.drag * dt); p.vy *= Math.exp(-p.drag * 0.5 * dt);
      p.x += (p.vx + (p.flutter ? Math.sin(age / 140 + p.seed) * p.flutter : 0)) * dt; p.y += p.vy * dt; p.r += p.vr * dt;
      if (p.y > ground - 2 && p.vy > 0) { // land: small bounce, then rest and slide to a stop
        p.y = ground - 2; p.vy = Math.abs(p.vy) > 120 ? -p.vy * 0.3 : 0; p.vx *= 0.55; p.vr *= 0.5;
        if (p.vy === 0) p.g = 0;
      }
      const fade = Math.min(1, (p.life - age) / (p.life * 0.3));
      p.el.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) rotate(${p.r.toFixed(0)}deg)`;
      p.el.style.opacity = fade.toFixed(3);
      x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x + 12); y1 = Math.max(y1, p.y + 12);
      continue;
    }
    const k = (t - p.t0) / p.dur;
    if (k < 0) continue;
    if (k >= 1) { p.el.remove(); live.splice(i, 1); particles--; if (!particles) needShape = true; continue; }
    const e = easeOut(k); const f = p.frames;
    let j = 0; while (j < f.length - 2 && e > f[j + 1].offset) j++;
    const a = f[j], b = f[j + 1], u = (e - a.offset) / Math.max(1e-6, b.offset - a.offset);
    const I = (m) => a[m] + (b[m] - a[m]) * u;
    const px = I('x'), py = I('y');
    p.el.style.transform = `translate(${px.toFixed(1)}px, ${py.toFixed(1)}px) scale(${I('s').toFixed(3)}) rotate(${I('r').toFixed(1)}deg)`;
    p.el.style.opacity = I('o').toFixed(3);
    x0 = Math.min(x0, px); y0 = Math.min(y0, py); x1 = Math.max(x1, px + 26); y1 = Math.max(y1, py + 26);
  }
  if (stars.length) { const h = headTopPx(); x0 = Math.min(x0, h.x - 52); x1 = Math.max(x1, h.x + 40); y0 = Math.min(y0, h.y - 12); y1 = Math.max(y1, h.y + 24); }
  if (x1 > x0) {
    const grew = x0 < pbox.x0 - 8 || y0 < pbox.y0 - 8 || x1 > pbox.x1 + 8 || y1 > pbox.y1 + 8;
    Object.assign(pbox, { x0, y0, x1, y1 });
    if (grew) needShape = true; else if (Math.random() < 0.15) needShape = true; // shrink now and then
  }
}
function onBite(mouth) {
  sounds.play('munch');
  const mp = worldToPx(mouth);
  crumbs(mp.x, mp.y + 4, st.eat.bites >= EAT.bites ? 12 : 8);
  squash = Math.max(squash, 0.12);
}
function headTopPx() {
  if (!N?.Head) return { x: L.x + L.w / 2, y: L.y + 60 };
  const v = new THREE.Vector3(0, 0.42, 0.05); N.Head.localToWorld(v); v.project(camera);
  return { x: L.x + (v.x + 1) / 2 * L.w, y: L.y + (1 - v.y) / 2 * L.h };
}
function zzz() {
  const h = headTopPx(); const x = h.x + 18, y = h.y - 6;
  particle('z', pick(['z', 'Z', 'z']), [{ x, y, s: 0.6, o: 0 }, { x: x + 10, y: y - 20, s: 1, o: 1, offset: 0.3 }, { x: x + 26, y: y - 55, s: 1.25, o: 0 }], 2600);
}
function heart() {
  const h = headTopPx(); const x = h.x + rand(-30, 25), y = h.y + rand(-5, 10);
  particle('heart', '♥', [{ x, y, s: 0.4, o: 0 }, { x, y: y - 15, s: 1.1, o: 1, offset: 0.3 }, { x: x + rand(-12, 12), y: y - 50, s: 0.9, o: 0 }], 1400);
}
function sweat() {
  const h = headTopPx(); const x = h.x + rand(34, 48) * (Math.random() < 0.5 ? -1 : 1) - 6, y = h.y - rand(0, 8);
  particle('sweat', '💧', [{ x, y, s: 0.5, o: 0 }, { x, y: y + 4, s: 0.9, o: 1, offset: 0.25 }, { x: x + rand(-4, 4), y: y + 26, s: 0.7, o: 0 }], 900);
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
function confetti(n = 40) {
  const h = headTopPx();
  for (let i = 0; i < n; i++) {
    const a = rand(-Math.PI * 0.95, -Math.PI * 0.05), sp = rand(220, 520);
    physParticle('confetti', {
      x: h.x + rand(-20, 20), y: h.y - 10, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 120,
      g: 620, drag: 1.6, vr: rand(-720, 720), r: rand(0, 360), life: rand(1800, 2700), delay: rand(0, 160),
      flutter: rand(20, 60), color: pick(CONFETTI), w: rand(5, 8), h: rand(8, 12),
    });
  }
}
// bamboo bits flying from the mouth while chewing
const CRUMBS = ['#7cc46a', '#5fa653', '#a7d77f', '#c9e39a', '#8fbf5a'];
function crumbs(x, y, n = 7) {
  for (let i = 0; i < n; i++) {
    const leaf = Math.random() < 0.3;
    physParticle(leaf ? 'crumb leaf' : 'crumb', {
      x: x + rand(-6, 6), y: y + rand(-3, 4), vx: rand(-150, 150), vy: rand(-170, -50),
      g: 980, drag: 0.8, vr: rand(-500, 500), r: rand(0, 180), life: rand(1300, 2000),
      color: pick(CRUMBS), w: leaf ? rand(7, 10) : rand(3, 5), h: leaf ? rand(3, 4) : rand(3, 5),
    });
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
  for (let i = 0; i < 8; i++) {
    _v.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z);
    obj.localToWorld(_v); _v.project(camera);
    const px = L.x + (_v.x + 1) / 2 * L.w, py = L.y + (1 - _v.y) / 2 * L.h;
    x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py);
  }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}
// The window shape clips drawing as well as clicks, so it must cover everything drawn this
// frame. Every visible mesh in the scene (panda, night cap, accessories, props, ground shadow)
// is projected with its current transform, so hops, dangling legs while dragged and raised
// arms are never cut off.
let shapeMeshes = null;
function collectShapeMeshes() {
  shapeMeshes = [];
  scene.traverse(o => {
    if (!o.isMesh || o.userData.isOutline) return;
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
    shapeMeshes.push(o);
  });
}
// loose: items the panda took off (lying beside it, or on the way): left out here, they get
// boxes of their own so the space between them and the panda stays click-through
function modelRectPx(loose = []) {
  if (!shapeMeshes) collectShapeMeshes();
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const o of shapeMeshes) {
    if (!isShown(o) || (loose.length && loose.some(g => isInside(o, g)))) continue;
    const box = o.geometry.boundingBox;
    for (let i = 0; i < 8; i++) {
      _v.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z);
      _v.applyMatrix4(o.matrixWorld).project(camera);
      const px = L.x + (_v.x + 1) / 2 * L.w, py = L.y + (1 - _v.y) / 2 * L.h;
      if (px < x0) x0 = px; if (px > x1) x1 = px; if (py < y0) y0 = py; if (py > y1) y1 = py;
    }
  }
  if (x1 < x0) return projectBox(pandaBox, N.Panda);
  // the 3D drawing can't leave the canvas
  x0 = Math.max(x0, L.x); y0 = Math.max(y0, L.y); x1 = Math.min(x1, L.x + L.w); y1 = Math.min(y1, L.y + L.h);
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}
function updateShape(force) {
  if (!N) return;
  if (HIT_MODE) { if (hitOn && !press && lastPtr) setHit(!!hitPanda(lastPtr.x, lastPtr.y)); return; }   // the panda walked away from a still pointer
  const t = now();
  const w = window.innerWidth, h = window.innerHeight;
  const rects = [];
  // margin: the shape lands a frame or so after the drawing; a fast hop moves ~15 px a frame
  const loose = wardrobe ? wardrobe.loose() : [];
  const pr = modelRectPx(loose); pr.x -= 14; pr.y -= 18; pr.width += 28; pr.height += 30;
  // going up: cover the whole rise to the top of the hop now, the shape lags a frame or two
  const v = Math.max(hop.pending ? hop.pending.v : 0, hop.v);
  if (v > 0) { const up = (v * v / 19.6) * (L.h / VIEW_H); pr.y -= up; pr.height += up; }
  rects.push(pr, ...looseRectsPx(loose));
  // the bubble's own box, plus the pop-in's overshoot (it grows to ~106% from its tail)
  if (bubbleVisible) { const b = bubbleBox, ox = Math.ceil(b.width * 0.06), oy = Math.ceil(b.height * 0.06); rects.push({ x: b.x - 4 - ox, y: b.y - 4 - oy, width: b.width + 8 + 2 * ox, height: b.height + 16 + oy }); }
  // window shapes clip drawing too: cover where particles fly
  if (particles > 0 && pbox.x1 > pbox.x0) rects.push({ x: pbox.x0 - 16, y: pbox.y0 - 16, width: pbox.x1 - pbox.x0 + 32, height: pbox.y1 - pbox.y0 + 32 });
  // snap outward to an 8 px grid: fewer updates, and the sent shape always contains the drawing
  const clean = rects.map(r => {
    const x = Math.max(0, Math.floor(r.x / 8) * 8), y = Math.max(0, Math.floor(r.y / 8) * 8);
    const xe = Math.min(w, Math.ceil((r.x + r.width) / 8) * 8), ye = Math.min(h, Math.ceil((r.y + r.height) / 8) * 8);
    return { x, y, width: xe - x, height: ye - y };
  }).filter(r => r.width > 2 && r.height > 2);
  // Grow at once (nothing is ever cut), shrink lazily: every 0.8 s let go of the room the last
  // 0.8 s didn't use. A swaying dance or a bobbing sign settles on its range instead of
  // reshaping the window (an X server round trip) nearly every frame.
  if (force || !shapeHold || shapeHold.length !== clean.length) { shapeHold = clean; shapeRecent = clean; shapeWinAt = t; }
  else {
    shapeRecent = clean.map((r, i) => unionRect(r, shapeRecent[i]));
    shapeHold = clean.map((r, i) => unionRect(r, shapeHold[i]));
    if (t - shapeWinAt >= 800) {
      const loose = shapeHold.some((m, i) => { const r = shapeRecent[i]; return r.x - m.x >= 16 || r.y - m.y >= 16 || m.x + m.width - r.x - r.width >= 16 || m.y + m.height - r.y - r.height >= 16; });
      if (loose) shapeHold = shapeRecent;
      shapeRecent = clean; shapeWinAt = t;
    }
  }
  const key = JSON.stringify(shapeHold);
  needShape = false; lastShapeAt = t;
  if (key === lastShape && !force) return;
  lastShape = key;
  api.invoke('pet:shape', shapeHold);
}
let shapeHold = null, shapeRecent = null, shapeWinAt = 0;

// Linux/X11: the box above only bounds the drawing. Where clicks land is the drawing itself:
// the pixels this frame actually covered (read back right after drawing), on a 4 px grid, one
// cell wider all round, plus the speech bubble. Faint pixels (the ground shadow, soft edges)
// don't count. Read a few times a second while the panda moves, now and then while it rests.
let INPUT_MASK = false, inputPixels = null, inputAt = 0, inputKey = '', inputDirty = true;
const CELL = 4;
function updateInputMask(t) {
  const wait = inputDirty ? 60 : isActive() ? 220 : 1500;
  if (t - inputAt < wait || st.held) return;
  inputAt = t; inputDirty = false;
  const gl = renderer.getContext(), W = gl.drawingBufferWidth, H = gl.drawingBufferHeight;
  if (!inputPixels || inputPixels.length !== W * H * 4) inputPixels = new Uint8Array(W * H * 4);
  gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, inputPixels);
  const k = W / L.w, cols = Math.ceil(L.w / CELL), rows = Math.ceil(L.h / CELL), on = new Uint8Array(cols * rows);
  const step = Math.max(1, Math.floor(k * 2));               // every 2 css px
  for (let y = 0; y < H; y += step) {
    const row = Math.min(rows - 1, Math.floor((H - 1 - y) / k / CELL)), base = y * W * 4;
    for (let x = 0; x < W; x += step) if (inputPixels[base + x * 4 + 3] > 110) on[row * cols + Math.min(cols - 1, Math.floor(x / k / CELL))] = 1;
  }
  // one cell wider all round: the outline's soft edge and a frame or two of movement
  const grown = new Uint8Array(cols * rows);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    if (!on[r * cols + c]) continue;
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
      const rr = r + dr, cc = c + dc; if (rr >= 0 && rr < rows && cc >= 0 && cc < cols) grown[rr * cols + cc] = 1;
    }
  }
  // runs per row, merged downwards while a run repeats exactly
  const rects = [], open = new Map();
  for (let r = 0; r <= rows; r++) {
    const runs = new Set();
    if (r < rows) for (let c = 0; c < cols;) {
      if (!grown[r * cols + c]) { c++; continue; }
      const c0 = c; while (c < cols && grown[r * cols + c]) c++;
      runs.add(`${c0},${c}`);
    }
    for (const [key, rect] of open) if (!runs.has(key)) { rects.push(rect); open.delete(key); } else rect[3] += CELL;
    for (const key of runs) if (!open.has(key)) { const [c0, c1] = key.split(',').map(Number); open.set(key, [L.x + c0 * CELL, L.y + r * CELL, (c1 - c0) * CELL, CELL]); }
  }
  if (bubbleVisible) { const b = bubbleBox; rects.push([b.x, b.y, b.width, b.height + 10]); }
  const key = rects.join(';');
  if (key === inputKey) return;
  inputKey = key;
  api.invoke('pet:input', { rects, dpr: window.devicePixelRatio || 1 }).then((ok) => { if (ok === false) INPUT_MASK = false; }).catch(() => {});
}

// Windows and macOS have no window shapes: the window lets every click through and only gets
// mouse moves (forwarded), so it asks to take clicks while the pointer is over the panda.
let HIT_MODE = false, hitOn = false, lastPtr = null;
function setHit(on) { if (on === hitOn) return; hitOn = on; api.invoke('pet:hit', on); }
window.addEventListener('mousemove', (e) => {
  if (!HIT_MODE) return;
  lastPtr = { x: e.clientX, y: e.clientY };
  if (!press) setHit(!!hitPanda(e.clientX, e.clientY));
});
document.addEventListener('mouseleave', () => { if (HIT_MODE && !press) { lastPtr = null; setHit(false); } });
function unionRect(a, b) { const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y); return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y }; }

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
  if (st.action && !act) { const done = st.action.name; st.action = null; actionEnded(done); }
  const signOn = !!st.sign;

  // ---- layer weights
  const target = {
    walk: st.walking && !st.held ? 1 : 0,
    hold: (st.held || st.falling) && !st.hang ? 1 : 0,
    sleep: st.sleeping && !st.held ? 1 : 0,
    work: (st.status === 'working' || st.status === 'waiting') && !st.held && !signOn ? 1 : 0,
    sign: signOn && !st.held && !st.hang ? 1 : 0,             // hanging: both paws on the edge, the sign waits
    wave: !st.hang && (act === 'wave' || (signOn && st.sign.kind !== 'error' && (ms - st.sign.since < 3500 || hop.y > 0.02))) ? 1 : 0,
    dance: act === 'dance' ? 1 : 0,
    eat: act === 'eat' ? 1 : 0,
    tea: act === 'tea' ? 1 : 0,
    think: act === 'think' || (st.status === 'waiting' && !signOn) ? 1 : 0,
    stretch: act === 'stretch' ? 1 : 0,
    dizzy: ms < st.dizzyUntil ? 1 : 0,
    happy: ms < st.happyUntil || ms < st.pettingUntil ? 1 : 0,
    sad: ms < st.sadUntil || (signOn && st.sign.kind === 'error') ? 1 : 0,
    ledge: st.ledge && !st.held && !st.falling && !st.walking ? 1 : 0,
    squish: (ms < st.squishUntil || st.squeezing) && !st.held ? 1 : 0,
    belly: ms < st.bellyUntil && !st.held ? 1 : 0,
    tickle: ms < st.tickleUntil && !st.held ? 1 : 0,
    five: act === 'five' ? 1 : 0,
    hang: st.hang && !st.held ? 1 : 0,
    reach: act === 'catch' && !st.catch?.held ? 1 : 0,
    cradle: act === 'catch' && st.catch?.held ? 1 : 0,
    peek: game?.kind === 'peek' && game.phase === 'cover' && !st.held ? 1 : 0,
    snow: act === 'snow' ? 1 : 0,
    sneeze: act === 'sneeze' ? 1 : 0,
  };
  for (const k in W) W[k] = damp(W[k], target[k], k === 'hold' ? 14 : k === 'ledge' ? 4 : k === 'squish' || k === 'five' || k === 'hang' || k === 'reach' || k === 'peek' ? 12 : 7, dt);
  if (live.length || game) watchVisitors(ms);
  if (st.catch) catchMoment(ms);
  // holding a cheek: the squeeze starts once the press has stayed put for a moment (a move drags)
  if (press && press.squeezeAt && !press.dragging && !st.squeezing && ms > press.squeezeAt && !st.sign && !st.sleeping) {
    st.squeezing = true; sounds.play('squeak'); st.lastInteraction = ms;
  }
  if (st.squeezing && ms > st.nextHeart) { heart(); st.nextHeart = ms + 520; }
  if (st.hang && ms > st.hang.nextPuff) { st.hang.nextPuff = ms + rand(700, 1100); sweat(); }

  // ---- hop physics
  if (hop.pending) { squash = Math.max(squash, 0.55); if (ms >= hop.pending.at) { hop.v = hop.pending.v; hop.pending = null; } }
  hop.v -= 9.8 * dt; hop.y += hop.v * dt;
  if (hop.y <= 0) { if (hop.v < -1.2) squash = Math.min(1, -hop.v * 0.12); hop.y = 0; hop.v = 0; }
  squash = damp(squash, 0, 10, dt);
  if (spinVel > 0) { spinAngle += spinVel * dt; if (spinAngle >= TAU) { spinAngle = 0; spinVel = 0; } }

  // ---- idle look-around & blink
  if (ms > st.nextBlink) { st.blinkUntil = ms + 130; st.nextBlink = ms + rand(2200, 5500) * (Math.random() < 0.15 ? 0.1 : 1); }
  if (ms > st.nextLook) { st.look = Math.random() < 0.35 ? { y: 0, z: 0, x: 0 } : { y: rand(-0.4, 0.4), z: rand(-0.14, 0.14), x: rand(-0.08, 0.1) }; st.nextLook = ms + rand(2500, 7000); }
  const look = { y: 0, z: 0, x: 0 };
  for (const k of ['y', 'z', 'x']) { lookCur[k] = damp(lookCur[k], st.look[k] * (1 - W.sleep) * (1 - W.work * 0.7) * (1 - W.tea * 0.85), 4, dt); look[k] = lookCur[k]; }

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
  p.headRz -= W.walk * 0.045 * Math.sin(walkPh); p.headRx += W.walk * 0.035 * Math.sin(2 * walkPh);
  p.bodyRy += W.walk * 0.55 * st.walkDir;

  // held / falling: dangle, wiggle with velocity
  const sway = clamp(-st.vx * 0.012, -0.45, 0.45);
  holdSway = damp(holdSway, sway, 6, dt);
  p.bodyRz += W.hold * holdSway;
  p.legLx += W.hold * 0.25 * Math.sin(t * 7); p.legRx += W.hold * 0.25 * Math.sin(t * 7 + 2);

  // ledge: legs hang over the panel's edge and swing, one forward while the other goes back;
  // the rhythm drifts between lazy swings and happy kicks, and settles while dozing
  if (W.ledge > 0.001) {
    const lg = st.ledge;
    if (lg) {
      if (ms > lg.nextMood) {
        lg.nextMood = ms + rand(2500, 6500);
        const r = Math.random();
        [lg.rateT, lg.ampT] = r < 0.2 ? [0, 0.04] : r < 0.75 ? [rand(0.7, 1.1), rand(0.2, 0.3)] : [rand(1.6, 2.1), rand(0.28, 0.36)];
      }
      lg.rate = damp(lg.rate, st.sleeping ? 0.3 : (lg.rateT ?? 0.9), 1.5, dt);
      lg.amp = damp(lg.amp, st.sleeping ? 0.03 : (lg.ampT ?? 0.3), 1.5, dt);
      lg.ph += dt * TAU * lg.rate;
    }
    const ph = lg?.ph ?? 0, amp = lg?.amp ?? 0.2, sw = Math.sin(ph);
    // straight down is ~1.42; stay a bit forward of it so the feet clear thin panels
    p.legLx += W.ledge * (1.0 + amp * sw); p.legRx += W.ledge * (1.0 - amp * sw);
    p.bodyRx += W.ledge * (0.05 + 0.015 * Math.sin(ph * 2));          // lean in a touch, rock with the kicks
    p.bodyRz += W.ledge * 0.02 * sw;
    p.headRx += W.ledge * 0.06; p.headRz += W.ledge * 0.03 * Math.sin(ph * 0.5);
    p.armLz += W.ledge * 0.22; p.armRz -= W.ledge * 0.22;             // paws on the edge beside the hips
    p.armLx -= W.ledge * 0.08; p.armRx -= W.ledge * 0.08;
  }

  // sleep: droop
  p.headRx += W.sleep * 0.34; p.headRz += W.sleep * 0.14; p.bodyRx += W.sleep * 0.08;
  p.armLz -= W.sleep * 0.1; p.armRz += W.sleep * 0.1;

  // work: type on the laptop
  const type = Math.sin(t * TAU * 5.5);
  p.headRx += W.work * 0.2;

  // sign: raised by its pole in the right paw (the arm is posed below), pumped gently
  const signBob = Math.sin(t * TAU * 0.9);
  const waveOsc = Math.sin(t * TAU * 2.1);
  p.headRz += W.wave * 0.1 * waveOsc + W.sign * 0.05 * Math.sin(t * TAU * 0.5);

  // dance
  const dph = t * TAU * 1.6;
  p.bodyRz += W.dance * 0.16 * Math.sin(dph); p.bodyRy += W.dance * 0.35 * Math.sin(dph / 2);
  p.lift += W.dance * 0.05 * Math.abs(Math.sin(dph));
  p.headRz -= W.dance * 0.18 * Math.sin(dph);

  // eat bamboo: lean in to bite, chew, settle back when done
  const eatEl = act === 'eat' && st.eat ? ms - st.action.start : -1;
  const ep = eatEl >= 0 ? eatPlan(eatEl) : null;
  const chewing = ep?.phase === 'chew', chewOsc = Math.sin(t * TAU * 4.5);
  if (ep) {
    p.headRx += W.eat * (0.3 * ep.c + (chewing ? 0.035 * chewOsc : 0) - (ep.phase === 'finish' ? 0.06 : 0));
    p.headRz += W.eat * (chewing ? 0.04 * Math.sin(t * TAU * 1.1) : 0);
    p.bodyRx += W.eat * 0.05 * ep.c;
  }

  // bamboo tea: lean over the cup to blow on it, lean in to each sip (the arms are too short to
  // bring it up to the mouth), lift the head for the "ahh"
  const teaEl = act === 'tea' && st.tea ? ms - st.action.start : -1;
  const tp = teaEl >= 0 ? teaPlan(teaEl) : null;
  if (tp) {
    p.headRx += W.tea * (0.12 * tp.blow + TEA_POSE.lean * tp.c - 0.12 * tp.ahh);
    p.bodyRx += W.tea * (0.03 * tp.blow + TEA_POSE.body * tp.c);
    p.headRz += W.tea * 0.05 * tp.c;
  }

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

  // touched: cheeks squished (eyes squeezed shut, a little wobble while held), belly giggles,
  // tickled feet kick, a tugged ear tips the head that way
  const wob = st.squeezing ? Math.sin(t * 19) : 0;
  p.headRz += W.squish * 0.05 * wob; p.headRx -= W.squish * 0.04;
  p.bodyRx -= W.belly * 0.05; p.headRx += W.belly * (0.12 + 0.03 * Math.sin(t * 16));
  p.bodyRz += W.belly * 0.05 * Math.sin(t * 16);
  const kick = Math.sin(t * 23);
  p.legLx -= W.tickle * (0.28 + 0.26 * kick); p.legRx -= W.tickle * (0.28 - 0.26 * kick);   // feet up, kicking in turn
  p.bodyRz += W.tickle * 0.08 * Math.sin(t * 15); p.headRz -= W.tickle * 0.1 * Math.sin(t * 15);
  p.lift += W.tickle * 0.02 * Math.abs(Math.sin(t * 11));
  p.armLz += W.tickle * (0.5 + 0.3 * Math.sin(t * 13)); p.armRz -= W.tickle * (0.5 + 0.3 * Math.sin(t * 13 + 1));
  p.headRz += st.earTug * 0.16 * (ms < earWiggleUntil ? 1 : 0);

  // hanging from a window's edge: paws up on it, legs scrambling below, looking up; pulling up,
  // the arms push down while the legs come up under it, one knee first
  const hg = st.hang, pullK = hg?.pullAt ? clamp((ms - hg.pullAt) / hg.pullMs, 0, 1) : 0;
  if (W.hang > 0.001) {
    const scr = Math.sin(t * TAU * 2.6), hangL = 1 - pullK;
    p.legLx += W.hang * (hangL * (1.25 + 0.5 * scr) - pullK * 0.1 * (1 - pullK) * 4);
    p.legRx += W.hang * (hangL * (1.25 - 0.5 * scr) + pullK * 0.6 * (1 - pullK));
    p.bodyRz += W.hang * hangL * 0.07 * Math.sin(t * TAU * 0.8);
    p.bodyRx += W.hang * hangL * 0.12;                                // tucked against the window
    p.headRx -= W.hang * (0.3 * hangL + 0.1);
    p.lift += W.hang * hangL * 0.012 * Math.sin(t * TAU * 2.6);
  }

  // reaching up for a bird, then holding it to the chest; catching snowflakes, head back and
  // mouth open, then a shiver; a butterfly on the nose: a breath in, then the sneeze
  p.headRx -= W.reach * 0.22 + W.snow * 0.32;
  p.headRx += W.cradle * 0.16; p.headRz += W.cradle * 0.06 * Math.sin(t * TAU * 0.7);
  const snowEl = act === 'snow' ? ms - st.action.start : 0, shiver = act === 'snow' && st.action.dur - snowEl < 1000;
  if (shiver) { p.bodyRz += W.snow * 0.05 * Math.sin(t * 46); p.headRz += W.snow * 0.04 * Math.sin(t * 46 + 1); }
  p.bodyRz += W.snow * 0.04 * Math.sin(t * TAU * 0.4);
  const snzK = act === 'sneeze' ? (ms - st.action.start) / st.action.dur : 0;
  if (W.sneeze > 0.001) { const inhale = Math.min(1, snzK / 0.45), jerk = snzK > 0.45 ? Math.exp(-(snzK - 0.45) * 9) : 0; p.headRx += W.sneeze * (-0.2 * inhale * (1 - jerk) + 0.32 * jerk); p.bodyRx += W.sneeze * 0.06 * jerk; }
  p.headRx += W.peek * 0.32; p.bodyRx += W.peek * 0.07;          // short arms: the face comes down to the paws

  // ear wiggle
  if (ms < earWiggleUntil) { p.earL = 0.35 * Math.sin(t * 30); p.earR = 0.35 * Math.sin(t * 30 + 1); }

  // ---- apply
  const sq = squash * 0.16;
  N.Panda.position.y = N.Panda.userData.rest.p.y + p.lift;
  N.Panda.scale.set(1 + sq * 0.6, (1 - sq) * (1 + breath * breathA * 0.3), 1 + sq * 0.6);
  setRot(N.Body, p.bodyRx, p.bodyRy, p.bodyRz);
  N.Body.scale.set(1, 1 + breath * breathA, 1);
  setRot(N.Head, p.headRx, p.headRy, p.headRz);
  { const k = W.squish * (1 + 0.25 * wob); N.Head.scale.set(1 + 0.075 * k, 1 - 0.06 * k, 1 + 0.03 * k); }
  if (W.belly > 0.01) N.Body.scale.set(1 + W.belly * 0.045 * Math.sin(t * 17), 1 + breath * breathA - W.belly * 0.03 * Math.sin(t * 17), 1 + W.belly * 0.03);
  // big arm poses are absolute targets in each arm's canonical frame (arm pointing down = 0)
  const type2 = Math.sin(t * TAU * 5.5), sway9 = Math.sin(t * 9);
  const R = { x: arms.R.rest.x + p.armRx, y: arms.R.rest.y, z: arms.R.rest.z + p.armRz };
  const L = { x: arms.L.rest.x + p.armLx, y: arms.L.rest.y, z: arms.L.rest.z + p.armLz };
  mixPose(R, { x: -1.2 - 0.1 * type2, y: 0, z: 0.28 }, W.work); mixPose(L, { x: -1.2 + 0.1 * type2, y: 0, z: -0.28 }, W.work);
  mixPose(R, { x: 0.1, y: 0, z: -1.25 - 0.15 * sway9 }, W.hold); mixPose(L, { x: 0.1, y: 0, z: 1.25 + 0.15 * Math.sin(t * 9 + 1) }, W.hold);
  if (W.eat > 0.01 && N.Bamboo && (N.Mouth_Open || N.Mouth_Smile)) {
    if (ep) {
      N.Panda.updateMatrixWorld(true);
      (N.Mouth_Open || N.Mouth_Smile).getWorldPosition(_m); _m.z -= 0.012; _m.y -= 0.004;
      const e = st.eat;
      if (ep.bite > e.bites) { e.bites = ep.bite; e.lfT = e.bites >= EAT.bites ? 0 : 1 - e.bites * 0.3; onBite(_m); }
      e.lf = damp(e.lf, e.lfT, 16, dt);
      const len = bambooTop * bambooScale * e.lf;
      _tr.set(0.03, -0.1, 0.07).add(_m);                            // resting spot below the mouth
      if (ep.phase === 'reach') _tp.copy(_m).add(_gp.set(0.09, -0.26, 0.12)).lerp(_tr, ep.k);
      else _tp.copy(_tr).lerp(_m, ep.c);                              // top of the stalk
      if (chewing) _tp.y += 0.006 * chewOsc;
      e.top = _tp.clone(); e.len = len; e.grow = ep.phase === 'reach' ? ep.k : 1;
      _gp.copy(_tp).addScaledVector(EAT_AXIS, -len);                // grip (bamboo pivot)
      e.grip = _gp.clone();
      if (ep.phase === 'finish') {                                    // pat the full belly
        const pat = 0.018 * Math.sin(t * TAU * 3), y0 = N.Panda.position.y + 0.21;
        e.R = aimArm(N.Arm_R, _ik.set(-0.06, y0 + pat, 0.34)); e.L = aimArm(N.Arm_L, _ik.set(0.06, y0 - pat, 0.34));
        if (!e.said && ep.k > 0.2) { e.said = true; heart(); setTimeout(heart, 250); say(pick(['Mmm, nefis!', 'Çıtır çıtır! 🎋', 'Oh be, doydum!', 'Bambu gibisi yok!']), 2200); sounds.play('giggle'); }
      } else {
        const lowR = _ik.copy(_gp).addScaledVector(EAT_AXIS, Math.min(len * 0.55, 0.12)); lowR.x -= 0.03; lowR.z += 0.03;
        e.R = aimArm(N.Arm_R, lowR);
        const lowL = _ik.copy(_gp).addScaledVector(EAT_AXIS, -0.02); lowL.x += 0.035; lowL.z += 0.02;
        e.L = aimArm(N.Arm_L, lowL);
      }
      if (chewing && ms > e.nextCrumb) { e.nextCrumb = ms + rand(220, 420); if (Math.random() < 0.45) { const mp = worldToPx(_m); crumbs(mp.x, mp.y + 4, 1 + (Math.random() < 0.3 ? 1 : 0)); } }
    }
    if (st.eat?.R) { mixPose(R, st.eat.R, W.eat); mixPose(L, st.eat.L, W.eat); }
  }
  if (W.tea > 0.01 && (N.Mouth_Open || N.Mouth_Smile)) {
    const e = st.tea;
    if (tp && e) {
      // the cup's place follows the mouth: held below it, raised to the lips for a sip; both paws
      // reach for its sides (they point at them, see aimArm)
      N.Panda.updateMatrixWorld(true);
      (N.Mouth_Open || N.Mouth_Smile).getWorldPosition(_m);
      if (tp.sip > e.sips) { e.sips = tp.sip; e.levelT = 1 - e.sips * 0.32; sounds.play('sip'); }
      if (tp.blowN > e.blown) { e.blown = tp.blowN; sounds.play('blow'); }
      e.level = damp(e.level, e.levelT, 4, dt);
      e.grow = tp.grow;
      _tr.copy(_m).add(TEA_POSE.hold); _tr.y += 0.03 * tp.blow;
      _gp.copy(_m).add(TEA_POSE.low);
      if (tp.phase === 'reach') _tp.copy(_gp).lerp(_tr, tp.k);
      else _tp.copy(_tr).lerp(_ik.copy(_m).add(TEA_POSE.sip), tp.c);
      if (tp.phase === 'finish') _tp.lerp(_gp, 1 - tp.grow);           // put away at the end
      e.pos = _tp.clone(); e.tilt = TEA_POSE.tiltHold + (TEA_POSE.tiltSip - TEA_POSE.tiltHold) * tp.c;
      e.R = aimArm(N.Arm_R, _ik.copy(_tp).add(_gp.set(-CUP.rt * 0.9, -0.015, -0.02)));
      e.L = aimArm(N.Arm_L, _ik.copy(_tp).add(_gp.set(CUP.rt * 0.9, -0.015, -0.02)));
      if (tp.phase === 'finish' && !e.said && tp.k > 0.1) {
        e.said = true; heart(); setTimeout(heart, 250); sounds.play('sigh');
        say(pick(['Mis gibi! 🍵', 'Bambu çayı gibisi yok 🎋', 'Oh, içim ısındı ☺️', 'Tam kıvamında, mmm!']), 2400);
      }
    }
    if (e?.R) { mixPose(R, e.R, W.tea); mixPose(L, e.L, W.tea); }
  }
  if (W.belly > 0.01) {                                              // paws on the giggling belly
    const y0 = N.Panda.position.y + 0.2, pat = 0.02 * Math.sin(t * TAU * 3.2);
    mixPose(R, aimArm(N.Arm_R, _ik.set(-0.07, y0 + pat, 0.33)), W.belly); mixPose(L, aimArm(N.Arm_L, _ik.set(0.07, y0 - pat, 0.33)), W.belly);
  }
  if (W.five > 0.01) {                                               // high five with the touched paw
    const k = act === 'five' ? (ms - st.action.start) / st.action.dur : 1, push = Math.sin(Math.min(1, k * 1.8) * Math.PI) * 0.25;
    if (st.fiveSide === 'L') mixPose(L, { x: -2.25 - push, y: 0, z: 0.3 }, W.five); else mixPose(R, { x: -2.25 - push, y: 0, z: -0.3 }, W.five);
    if (act === 'five' && !st.fiveClapped && k > 0.45) { st.fiveClapped = true; sounds.play('pop'); const h = headTopPx(); mark('✋'); particle('heart', '✦', [{ x: h.x + (st.fiveSide === 'L' ? 40 : -60), y: h.y + 30, s: 0.4, o: 0 }, { x: h.x + (st.fiveSide === 'L' ? 46 : -66), y: h.y + 22, s: 1.3, o: 1, offset: 0.3 }, { x: h.x + (st.fiveSide === 'L' ? 50 : -70), y: h.y + 14, s: 1, o: 0 }], 700); }
  }
  if (W.hang > 0.01) {
    if (hg?.pullAt && N.Hand_R_Socket) {
      // pulling up: the paws stay on the edge (a little in front, on top of it) while the window
      // rises, so the arms swing from up to pushing down. The edge moves down the scene as much as
      // the window has gone up.
      if (!hg.grip) {
        N.Hand_R_Socket.getWorldPosition(_hgA);
        _hgB.copy(_hgA).project(camera); const y0 = _hgB.y; _hgB.copy(_hgA); _hgB.y += 0.1; _hgB.project(camera);
        hg.grip = { x: _hgA.x, y: _hgA.y, z: _hgA.z + 0.12, cx: N.Panda.position.x, sy: window.screenY, wpp: 0.1 / Math.max(1e-3, (_hgB.y - y0) / 2 * L.h) };
      }
      const g = hg.grip, y = g.y - (g.sy - window.screenY) * g.wpp;
      mixPose(R, aimArm(N.Arm_R, _hgA.set(g.x, y, g.z)), W.hang);
      mixPose(L, aimArm(N.Arm_L, _hgA.set(2 * g.cx - g.x, y, g.z)), W.hang);
    } else {                                                        // paws up on the edge
      const sw = 0.06 * Math.sin(t * TAU * 2.6);
      mixPose(R, { x: -0.25, y: 0, z: -2.85 + sw }, W.hang); mixPose(L, { x: -0.25, y: 0, z: 2.85 + sw }, W.hang);
    }
  }
  mixPose(R, { x: -0.4, y: 0, z: -2.55 }, W.reach); mixPose(L, { x: -0.4, y: 0, z: 2.55 }, W.reach);
  if (W.cradle > 0.01 || W.peek > 0.01) {
    // the paws: together in front of the chest (a bird in them), or over the eyes (peekaboo)
    const y0 = N.Panda.position.y;
    if (W.cradle > 0.01) { mixPose(R, aimArm(N.Arm_R, _ik.set(-0.035, y0 + 0.36, 0.36)), W.cradle); mixPose(L, aimArm(N.Arm_L, _ik.set(0.035, y0 + 0.36, 0.36)), W.cradle); }
    if (W.peek > 0.01 && N.Blush_L && N.Blush_R) {
      for (const [arm, blush, pose] of [[N.Arm_R, N.Blush_R, R], [N.Arm_L, N.Blush_L, L]]) { blush.getWorldPosition(_hgB); _hgB.y += 0.06; _hgB.z += 0.12; _hgB.x *= 0.8; mixPose(pose, aimArm(arm, _hgB), W.peek); }
    }
  }
  mixPose(R, { x: -1.75, y: 0, z: 0.75 }, W.think);
  mixPose(R, { x: 0.1, y: 0, z: -2.9 }, W.stretch); mixPose(L, { x: 0.1, y: 0, z: 2.9 }, W.stretch);
  mixPose(R, { x: 0.2, y: 0, z: -(1.5 + 0.6 * Math.sin(dph + Math.PI)) }, W.dance); mixPose(L, { x: 0.2, y: 0, z: 1.5 + 0.6 * Math.sin(dph) }, W.dance);
  mixPose(L, { x: 0.25, y: 0, z: 2.3 + 0.38 * waveOsc }, W.wave);
  mixPose(R, { x: SIGN_ARM.x, y: SIGN_ARM.y, z: SIGN_ARM.z + 0.06 * signBob }, W.sign);
  // taking the hat (glasses…) off before sleep and back on after: the paw follows the item
  if (wearReach?.R) mixPose(R, aimArm(N.Arm_R, wearReach.R.pos), wearReach.R.w);
  if (wearReach?.L) mixPose(L, aimArm(N.Arm_L, wearReach.L.pos), wearReach.L.w);
  applyArm(N.Arm_R, arms.R, R); applyArm(N.Arm_L, arms.L, L);
  setRot(N.Leg_L, p.legLx, 0, 0); setRot(N.Leg_R, p.legRx, 0, 0);
  // ears lag behind vertical motion (secondary motion)
  const earT = clamp(hop.v * 0.09, -0.3, 0.3) + W.walk * 0.05 * Math.sin(2 * walkPh) + (st.held ? 0.12 * Math.sin(t * 7) : 0);
  earSpring.v += ((earT - earSpring.x) * 140 - earSpring.v * 10) * dt; earSpring.x += earSpring.v * dt;
  setRot(N.Ear_L, earSpring.x, 0, p.earL); setRot(N.Ear_R, earSpring.x, 0, p.earR);
  if (N.Tail) setRot(N.Tail, 0, 0, 0.25 * Math.sin(t * 2) * (1 - W.sleep));

  // ---- face
  const dizzy = W.dizzy > 0.5, sleeping = W.sleep > 0.5;
  const happyEyes = W.happy > 0.5 || W.squish > 0.5 || W.belly > 0.5 || W.tickle > 0.5 || W.five > 0.5 || W.cradle > 0.5 || (signOn && st.sign.kind === 'done' && ms - st.sign.since < 2500) || W.dance > 0.5 || (W.eat > 0.5 && (chewing || ep?.phase === 'finish')) || (W.tea > 0.5 && tp?.phase === 'finish');
  const strain = W.hang > 0.5 && (pullK > 0 || Math.sin(t * TAU * 0.45) > 0.3);
  const closed = !dizzy && (sleeping || ms < st.blinkUntil || W.sad > 0.5 || ms < st.yawnUntil - 400 || strain || W.peek > 0.5 || (W.sneeze > 0.5 && snzK > 0.25 && snzK < 0.7) || (W.snow > 0.5 && shiver) || (W.tea > 0.5 && tp?.phase === 'sip'));
  setVis('Eyes_Dizzy', dizzy);
  setVis('Eyes_Closed', closed);
  setVis('Eyes_Happy', !dizzy && !closed && happyEyes);
  setVis('Eyes_Open', !dizzy && !closed && !happyEyes);
  const talking = ms < st.talkUntil && Math.sin(t * TAU * 6) > -0.1;
  const mouthOpen = talking || ms < st.yawnUntil || W.hold > 0.5 || (W.eat > 0.5 && ep && ((ep.phase === 'approach' && ep.c > 0.35 && ep.c < 0.97) || (chewing && chewOsc > 0.1))) || (W.happy > 0.5 && ms < st.happyUntil) || W.dance > 0.5 || W.belly > 0.5 || W.tickle > 0.5 || (st.squeezing && W.squish > 0.5) || W.hang > 0.5 || (W.snow > 0.5 && !shiver) || (W.sneeze > 0.5 && snzK > 0.4 && snzK < 0.6) || (W.reach > 0.5 && hop.y > 0.05) || (W.tea > 0.5 && !!tp && (tp.puff || tp.ahh > 0.3));
  setVis('Mouth_Open', mouthOpen); setVis('Mouth_Smile', !mouthOpen);
  const teaMouth = W.tea > 0.5 && tp && !talking ? (tp.puff ? [0.45, 0.5] : tp.ahh > 0.3 ? [0.85, 0.75] : null) : null;   // "o" to blow, then "ahh"
  if (N.Mouth_Open && mouthOpen) { const k = ms < st.yawnUntil ? 1.6 : talking ? 0.7 + 0.4 * Math.abs(Math.sin(t * TAU * 6)) : 1; if (teaMouth) N.Mouth_Open.scale.set(teaMouth[0], teaMouth[1], 1); else N.Mouth_Open.scale.set(st.squeezing ? 0.6 : 1, W.eat > 0.5 && chewing ? 0.55 : W.eat > 0.5 && ep ? 1.15 : st.squeezing ? 0.7 : W.tickle > 0.5 ? 1 + 0.25 * Math.abs(kick) : k, 1); }
  const blushOn = S?.appearance?.blush !== false;
  setVis('Blush_L', blushOn); setVis('Blush_R', blushOn);
  if (blushOn && N.Blush_L) { const b = 1 + 0.25 * W.happy + 0.55 * W.squish + 0.2 * (W.belly + W.tickle) + (chewing ? 0.18 + 0.08 * Math.abs(chewOsc) : 0) + (tp && tp.phase !== 'reach' ? 0.2 * W.tea : 0); N.Blush_L.scale.setScalar(b); N.Blush_R.scale.setScalar(b); }
  setVis('NightCap', W.sleep > 0.35 && (!wardrobe || wardrobe.headClear()));

  // ---- props follow the paws
  N.Panda.updateMatrixWorld(true);
  wearReach = wardrobe ? wardrobe.update(dt, st.sleeping || W.sleep > 0.3) : null;
  setVis('Laptop', W.work > 0.2);
  if (N.Laptop?.visible) {
    N.Laptop.position.copy(N.Laptop.userData.rest.p); N.Laptop.position.y += N.Panda.position.y - N.Panda.userData.rest.p.y;
    N.Laptop.scale.setScalar(Math.min(1, W.work * 1.2));
  }
  const socket = N.Hand_R_Socket;
  setVis('Sign', W.sign > 0.3);
  if (N.Sign?.visible && SIGN.ok) {
    // the pole's grip sits in the right paw; the board grows in on top of it, leans out at a
    // slant and sways about the paw. The pole keeps its world length while the board grows.
    const k = Math.min(1, W.sign * 1.3) * SIGN.scale;
    N.Sign.rotation.set(0, 0, SIGN.tilt + 0.03 * Math.sin(t * TAU * 0.5));
    N.Sign.scale.setScalar(k);
    const grip = SIGN.stubBottom - SIGN.pole / k;
    if (signPole) {
      const top = SIGN.stubBottom + 0.02, bottom = grip - 0.05 / k;
      signPole.scale.set(1, top - bottom, 1); signPole.position.set(SIGN.x, (top + bottom) / 2, SIGN.z);
    }
    N.Hand_R_Socket.getWorldPosition(_w); N.Props.worldToLocal(_w);
    _sv.set(SIGN.x, grip, SIGN.z).multiplyScalar(k).applyEuler(N.Sign.rotation);
    N.Sign.position.copy(_w).sub(_sv);
  }
  const bam = st.eat;
  setVis('Bamboo', W.eat > 0.3 && !!bam?.grip && bam.lf > 0.04);
  if (N.Bamboo?.visible) {
    // stalk from the grip toward the mouth; bites shorten it from the top
    _w.copy(bam.grip); N.Props.worldToLocal(_w); N.Bamboo.position.copy(_w);
    N.Bamboo.quaternion.setFromUnitVectors(_up, EAT_AXIS);
    const sc = bambooScale * bam.grow;
    N.Bamboo.scale.set(sc * 1.55, sc * bam.lf, sc * 1.55); // a bit chunkier than the model so it reads at this size
  }
  const tea = st.tea;
  if (teaCup) {
    const on = W.tea > 0.3 && !!tea?.pos && tea.grow > 0.03;
    if (teaCup.visible !== on) { teaCup.visible = on; needShape = true; }
    if (on) {
      _w.copy(tea.pos); teaCup.parent.worldToLocal(_w); teaCup.position.copy(_w);
      teaCup.rotation.set(tea.tilt, 0, 0);
      teaCup.scale.setScalar(tea.grow);
      // the tea goes down with each sip; the cup narrows toward its foot
      const y = (-0.5 + 0.1 + 0.78 * tea.level) * CUP.h;
      teaLiquid.visible = tea.level > 0.04;
      teaLiquid.position.y = y; teaLiquid.scale.setScalar(cupRadius(y) / CUP.rt);
      // steam from the rim, blown aside while the panda blows, none while the cup is at the lips
      if (tp && tp.c < 0.4 && tp.grow > 0.6 && ms > tea.nextSteam) {
        tea.nextSteam = ms + (tp.puff ? 170 : rand(320, 480));
        teaCup.updateMatrixWorld(true);
        teaCup.localToWorld(_sv.set(rand(-0.4, 0.4) * CUP.rt, CUP.h / 2, 0));
        const px = worldToPx(_sv); steam(px.x, px.y, tp.puff);
      }
    }
  }
  if (shadow) {
    const air = p.lift + (st.held ? 0.4 : 0);
    shadow.visible = !st.held && !st.falling;
    shadow.scale.setScalar(clamp(1 - air * 0.8, 0.4, 1) * (1 - W.ledge * 0.3));
    shadow.material.opacity = clamp(1 - air, 0.3, 1) * (1 - W.ledge * 0.45);
  }

  updateStars(dizzy, t);
}
const lookCur = { y: 0, z: 0, x: 0 };
const DOWN = new THREE.Vector3(0, -1, 0);
const arms = { L: { rest: { x: 0, y: 0, z: 0 }, align: new THREE.Quaternion() }, R: { rest: { x: 0, y: 0, z: 0 }, align: new THREE.Quaternion() } };
let standLift = 0.08;
// The sign is a picket sign: the wood stub under the board is extended by a pole down to the
// right paw, raised beside the head (screen left; a night cap droops to the other side).
// The sign is held up and out at a slant beside the head, not straight up over it: the paw at
// about cheek height, the pole leaning out by `tilt` radians, `pole` of it below the board.
const SIGN_ARM = { x: 0.15, y: 0, z: -2.4 };
const SIGN = { ok: false, scale: 0.72, tilt: 0.45, x: 0, z: 0, r: 0.012, stubBottom: 0, top: 0.3, pole: 0.3 };
let signPole = null;
const _sv = new THREE.Vector3();
const _q = new THREE.Quaternion(), _e = new THREE.Euler();
function mixPose(a, b, w) { if (w <= 0.001) return; a.x += (b.x - a.x) * w; a.y += (b.y - a.y) * w; a.z += (b.z - a.z) * w; }
function applyArm(arm, info, e) { if (!arm) return; _e.set(e.x, e.y, e.z, 'XYZ'); arm.quaternion.setFromEuler(_e).multiply(info.align); }

// A paw reaching for a point: the canonical arm angles (see applyArm) that point the arm at a
// world position. The arm is rigid, so a point out of reach is pointed at, not touched.
const _ik = new THREE.Vector3(), _ikq = new THREE.Quaternion(), _ike = new THREE.Euler();
function aimArm(arm, world) {
  _ik.copy(world); arm.parent.worldToLocal(_ik); _ik.sub(arm.position).normalize();
  _ike.setFromQuaternion(_ikq.setFromUnitVectors(DOWN, _ik), 'XYZ');
  return { x: _ike.x, y: _ike.y, z: _ike.z };
}
function worldToPx(v) { _ik.copy(v).project(camera); return { x: L.x + (_ik.x + 1) / 2 * L.w, y: L.y + (1 - _ik.y) / 2 * L.h }; }

// Hops start with a short crouch (anticipation) unless it is a startle.
function hopUp(v, crouchMs = 110) {
  if (hop.y > 0.01 || hop.pending || st.hang) return;
  hop.pending = { v, at: now() + crouchMs };
}

// Eating bamboo: reach for it, then a few bites (bring it to the mouth, bite, crumbs fly,
// it gets shorter, chew), then a satisfied belly pat. Times in ms since the action started.
const EAT = { reach: 650, cycle: 1650, bites: 3, approach: 480, back: 320, finish: 1500 };
EAT.dur = EAT.reach + EAT.cycle * EAT.bites + EAT.finish;
const smooth01 = (k) => k <= 0 ? 0 : k >= 1 ? 1 : k * k * (3 - 2 * k);
function eatPlan(el) {
  if (el < EAT.reach) return { phase: 'reach', k: smooth01(el / EAT.reach), c: 0, bite: 0 };
  const e2 = el - EAT.reach, i = Math.floor(e2 / EAT.cycle);
  if (i >= EAT.bites) return { phase: 'finish', k: smooth01((e2 - EAT.bites * EAT.cycle) / 450), c: 0, bite: EAT.bites };
  const u = e2 - i * EAT.cycle;
  if (u < EAT.approach) return { phase: 'approach', c: smooth01(u / EAT.approach), bite: i };
  if (u < EAT.approach + EAT.back) return { phase: 'back', c: 1 - smooth01((u - EAT.approach) / EAT.back), bite: i + 1 };
  return { phase: 'chew', c: 0, bite: i + 1 };
}
let bambooTop = 0.46, bambooScale = 0.56;

// Bamboo tea: the cup comes up into both paws, the panda blows on it twice, takes a few sips
// leaning in to it (eyes closed, the tea goes down), then an "ahh" and the cup is put away.
// Times in ms since the action started.
const TEA = { reach: 700, blow: 1500, cycle: 1900, sips: 2, approach: 550, sip: 750, back: 450, finish: 1800 };
TEA.dur = TEA.reach + TEA.blow + TEA.cycle * TEA.sips + TEA.finish;
function teaPlan(el) {
  const out = { phase: 'hold', k: 1, c: 0, blow: 0, puff: false, blowN: 0, ahh: 0, sip: 0, grow: 1 };
  if (el < TEA.reach) return { ...out, phase: 'reach', k: smooth01(el / TEA.reach), grow: smooth01(el / (TEA.reach * 0.6)) };
  let e = el - TEA.reach;
  if (e < TEA.blow) {
    const k = e / TEA.blow, puff = (k > 0.12 && k < 0.42) || (k > 0.55 && k < 0.85);
    return { ...out, phase: 'blow', blow: Math.sin(Math.PI * k), puff, blowN: k > 0.55 ? 2 : k > 0.12 ? 1 : 0 };
  }
  e -= TEA.blow;
  const blowN = 2, i = Math.floor(e / TEA.cycle);
  if (i >= TEA.sips) {
    const f = e - TEA.sips * TEA.cycle;
    return { ...out, phase: 'finish', k: f / TEA.finish, blowN, sip: TEA.sips, ahh: f < 800 ? Math.sin(Math.PI * f / 800) : 0, grow: 1 - smooth01((f - (TEA.finish - 450)) / 450) };
  }
  const u = e - i * TEA.cycle;
  if (u < TEA.approach) return { ...out, phase: 'approach', c: smooth01(u / TEA.approach), blowN, sip: i };
  if (u < TEA.approach + TEA.sip) return { ...out, phase: 'sip', c: 1, blowN, sip: i + 1 };
  if (u < TEA.approach + TEA.sip + TEA.back) return { ...out, phase: 'back', c: 1 - smooth01((u - TEA.approach - TEA.sip) / TEA.back), blowN, sip: i + 1 };
  return { ...out, blowN, sip: i + 1 };
}
// where the cup's centre goes, from the mouth: held in front of the chest, raised to the lips
// (the head and body lean in to meet it), and where it comes from; tilt: toward the camera while
// held so the tea shows, toward the face to sip
const TEA_POSE = { hold: new THREE.Vector3(0, -0.185, 0.065), sip: new THREE.Vector3(0, -0.035, 0.09), low: new THREE.Vector3(0, -0.3, 0.1),
  tiltHold: 0.3, tiltSip: -0.5, lean: 0.2, body: 0.06 };
// A cream cup with a bamboo-green band and a bamboo sprig on its front, green tea inside, the handle
// on the panda's right. Sizes in world units (the head is about 0.5 wide).
const CUP = { h: 0.13, rt: 0.066, rb: 0.054 };
const cupRadius = (y) => CUP.rb + (CUP.rt - CUP.rb) * (y / CUP.h + 0.5);
let teaCup = null, teaLiquid = null;
function makeTeaCup() {
  const parent = N.Props || root;
  if (teaCup || !parent) return;
  const g = new THREE.Group(); g.name = 'TeaCup'; g.visible = false;
  const toon = (color, extra = {}) => new THREE.MeshToonMaterial({ color, ...extra });
  const add = (geo, mat, name, pos, rot = [0, 0, 0], scale = [1, 1, 1], outline = false) => {
    const m = new THREE.Mesh(geo, mat); m.name = name; m.position.set(...pos); m.rotation.set(...rot); m.scale.set(...scale); g.add(m);
    if (outline && outlineMat) { const hull = new THREE.Mesh(geo, outlineMat); hull.name = `${name}__outline`; hull.userData.isOutline = true; hull.raycast = () => {}; m.add(hull); }
    return m;
  };
  const cream = toon(0xfff3e0, { side: THREE.DoubleSide }), green = toon(0x79c27c), leaf = toon(0x8fd694);
  add(new THREE.CylinderGeometry(CUP.rt, CUP.rb, CUP.h, 32, 1, true), cream, 'TeaCup_Wall', [0, 0, 0], undefined, undefined, true);
  add(new THREE.CircleGeometry(CUP.rb, 32), cream, 'TeaCup_Foot', [0, -CUP.h / 2, 0], [Math.PI / 2, 0, 0]);
  add(new THREE.TorusGeometry(CUP.rt, 0.006, 8, 40), cream, 'TeaCup_Rim', [0, CUP.h / 2, 0], [Math.PI / 2, 0, 0]);
  const by0 = -0.36 * CUP.h, by1 = -0.18 * CUP.h;
  add(new THREE.CylinderGeometry(cupRadius(by1) + 0.0015, cupRadius(by0) + 0.0015, by1 - by0, 32, 1, true), green, 'TeaCup_Band', [0, (by0 + by1) / 2, 0]);
  // the sprig: a short stalk with a node, two leaves off it to the same side
  const sy = 0.08 * CUP.h, sz = cupRadius(sy) + 0.001;
  add(new THREE.CylinderGeometry(0.0045, 0.0045, 0.05, 8), green, 'TeaCup_Stalk', [-0.008, sy, sz], [0.17, 0, 0]);
  add(new THREE.TorusGeometry(0.0048, 0.0018, 6, 12), toon(0x559d59), 'TeaCup_Node', [-0.008, sy, sz], [Math.PI / 2, 0, 0]);
  for (const [y, a] of [[0.016, -0.95], [-0.004, -1.25]]) {
    add(new THREE.SphereGeometry(0.02, 12, 8), leaf, 'TeaCup_Leaf', [0.006 + 0.006 * -a, sy + y, cupRadius(sy + y) + 0.002], [0, 0, a], [0.38, 1.1, 0.2]);
  }
  // the handle: an open ring in the cup's plane, its gap toward the cup
  add(new THREE.TorusGeometry(0.03, 0.0085, 8, 20, Math.PI * 1.25), cream, 'TeaCup_Handle', [-(CUP.rt + CUP.rb) / 2 - 0.022, -0.004, 0], [0, 0, Math.PI * 0.375], undefined, true);
  teaLiquid = add(new THREE.CircleGeometry(CUP.rt - 0.006, 32), new THREE.MeshBasicMaterial({ color: 0xb4d37a }), 'TeaCup_Tea', [0, 0, 0], [-Math.PI / 2, 0, 0]);
  parent.add(g);
  g.traverse(o => { if (o.isMesh) o.geometry.computeBoundingBox(); });
  teaCup = g; shapeMeshes = null;
}
// a wisp of steam rising from (x, y) px, or blown aside
function steam(x, y, blown) {
  const side = pick([-1, 1]), dx = blown ? side * rand(22, 34) : rand(-5, 5), sway = rand(-7, 7);
  particle('steam', '~', [{ x: x - 7, y: y - 16, s: 0.55, o: 0, r: 90 }, { x: x - 7 + dx * 0.45 + sway, y: y - (blown ? 22 : 34), s: 0.9, o: 0.9, r: 80 + side * 10, offset: 0.3 },
    { x: x - 7 + dx - sway, y: y - (blown ? 30 : 64), s: 1.35, o: 0, r: 100 }], blown ? 650 : 1500);
}
const EAT_AXIS = new THREE.Vector3(-0.3, 1, -0.22).normalize(); // grip -> mouth: up, to the panda's right, back
const _m = new THREE.Vector3(), _tp = new THREE.Vector3(), _tr = new THREE.Vector3(), _gp = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);
const earSpring = { x: 0, v: 0 };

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
  if (N.Bamboo) {
    // top of the stalk above its pivot, in the bamboo's own space: scale it so ~0.26 sticks
    // out above the grip (the paws can reach that far below the mouth)
    const inv = new THREE.Matrix4().copy(N.Bamboo.matrixWorld).invert(); let top = 0;
    N.Bamboo.traverse(o => { if (!o.isMesh || o.userData.isOutline) return; o.geometry.computeBoundingBox(); const b = o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld).applyMatrix4(inv); top = Math.max(top, b.max.y); });
    if (top > 0.05) { bambooTop = top; bambooScale = 0.26 / top; }
  }
  if (N.Sign && N.Hand_R_Socket && N.Arm_R) calibrateSign();
}
function calibrateSign() {
  // in the sign's own space: the face, the board's top, and the thin stub of wood under the board
  N.Sign.updateWorldMatrix(true, true);
  const inv = new THREE.Matrix4().copy(N.Sign.matrixWorld).invert(), v = new THREE.Vector3();
  const verts = (o, fn) => { const m = inv.clone().multiply(o.matrixWorld), pos = o.geometry.attributes.position; for (let i = 0; i < pos.count; i++) fn(v.fromBufferAttribute(pos, i).applyMatrix4(m)); };
  const face = { x0: Infinity, x1: -Infinity, y0: Infinity };
  if (N.Sign_FaceMesh) verts(N.Sign_FaceMesh, (p) => { face.x0 = Math.min(face.x0, p.x); face.x1 = Math.max(face.x1, p.x); face.y0 = Math.min(face.y0, p.y); });
  const stub = { n: 0, x0: Infinity, x1: -Infinity, z0: Infinity, z1: -Infinity, y0: Infinity };
  let top = -Infinity;
  N.Sign.traverse(o => {
    if (!o.isMesh || o.userData.isOutline || o === N.Sign_FaceMesh) return;
    verts(o, (p) => {
      top = Math.max(top, p.y);
      if (p.y < face.y0 - 0.02) { stub.n++; stub.x0 = Math.min(stub.x0, p.x); stub.x1 = Math.max(stub.x1, p.x); stub.z0 = Math.min(stub.z0, p.z); stub.z1 = Math.max(stub.z1, p.z); stub.y0 = Math.min(stub.y0, p.y); }
    });
  });
  if (!Number.isFinite(face.y0) || !Number.isFinite(top)) return;
  if (stub.n) Object.assign(SIGN, { x: (stub.x0 + stub.x1) / 2, z: (stub.z0 + stub.z1) / 2, r: clamp((stub.x1 - stub.x0) / 2, 0.006, 0.014), stubBottom: stub.y0 });
  else Object.assign(SIGN, { x: (face.x0 + face.x1) / 2, z: 0, stubBottom: face.y0 });
  SIGN.top = top;
  SIGN.ok = true;
}
function addSignPole() {
  if (!SIGN.ok || signPole) return;
  let wood = null; N.Sign.traverse(o => { if (!wood && o.isMesh && !o.userData.isOutline && o !== N.Sign_FaceMesh) wood = o.material; });
  signPole = new THREE.Mesh(new THREE.CylinderGeometry(SIGN.r * 0.9, SIGN.r, 1, 10), wood);
  signPole.name = 'Sign_Pole';
  if (outlineMat) { const hull = new THREE.Mesh(signPole.geometry, outlineMat); hull.name = 'Sign_Pole__outline'; hull.userData.isOutline = true; hull.raycast = () => {}; signPole.add(hull); }
  N.Sign.add(signPole);
  signPole.geometry.computeBoundingBox();
  shapeMeshes = null;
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
    else if (Math.random() < 0.04 && st.sign.kind !== 'error' && hop.y < 0.01) hopUp(1.2);
    return;
  }
  if (st.ledge) {
    if (ms > st.ledge.until || !VP.ledge) endLedge();
    return;
  }
  if (game || st.status !== 'idle' || st.action || st.walking) return;
  const k = activityScale();
  // been up on a window for a while: jump back down
  if (VP.seat === 'window' && ms > st.seatLeaveAt) { st.seatLeaveAt = ms + 20000; api.invoke('pet:hop-down'); return; }
  if (b.wander && ms > st.nextWander) { st.nextWander = ms + rand(30000, 80000) * k; requestWalk(false); return; }
  if (ms > st.nextIdle) {
    st.nextIdle = ms + rand(25000, 60000) * k;
    const options = ['wave', 'eat', 'tea', 'stretch', 'ears', 'look', 'hop'];
    if (VP.ledge) options.push('ledge', 'ledge');
    if (VP.seat !== 'window' && ms > st.nextVisit && S?.behavior?.windowSeats !== false && S?.behavior?.windowVisits !== false) options.push('visit');
    if (S?.behavior?.activity === 'playful') options.push('dance', 'spin', 'jump');
    if (b.visitors !== false && ms > st.nextVisitor) options.push('visitor', 'visitor');
    const a = pick(options);
    if (a === 'ears') { earWiggleUntil = ms + 700; }
    else if (a === 'look') { st.look = { y: rand(-0.5, 0.5), z: rand(-0.2, 0.2), x: -0.1 }; }
    else if (a === 'hop') { hopUp(1.4); }
    else if (a === 'ledge') { sitOnLedge(); }
    else if (a === 'visit') { st.nextVisit = ms + rand(240000, 540000) * k; api.invoke('pet:visit', false); }
    else if (a === 'visitor') { st.nextVisitor = ms + rand(240000, 600000) * k; visitor(); }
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
  ndc.set((cx - L.x) / L.w * 2 - 1, -((cy - L.y) / L.h) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  const targets = [N.Panda]; if (N.Sign?.visible) targets.push(N.Sign);
  const hits = raycaster.intersectObjects(targets, true).filter(h => !h.object.userData.isOutline && isShown(h.object));
  if (!hits.length) return null;
  const h = hits[0];
  let o = h.object, part = 'body', item = false;
  while (o) {
    const n = o.name || '';
    if (n === 'Sign') return 'sign';
    if (n.startsWith('Accessory_')) item = true;
    else if (n === 'Head') { part = 'head'; break; }
    else if (!item && (n === 'Leg_L' || n === 'Leg_R')) return 'foot';
    else if (!item && (n === 'Ear_L' || n === 'Ear_R')) return n === 'Ear_L' ? 'earL' : 'earR';
    else if (!item && (n === 'Arm_L' || n === 'Arm_R')) return n === 'Arm_L' ? 'pawL' : 'pawR';
    o = o.parent;
  }
  if (item) return part === 'head' ? 'head' : 'body';                    // a hat, the scarf: not the panda's skin
  if (part === 'head') {
    // the cheeks: around the blush spots (their places, so this works with the blush turned off)
    for (const b of [N.Blush_L, N.Blush_R]) if (b) { b.getWorldPosition(_bl); if (_bl.distanceTo(h.point) < CHEEK_R) return 'cheek'; }
    return 'head';
  }
  if (h.face) { _hn.copy(h.face.normal).transformDirection(h.object.matrixWorld); if (_hn.z > 0.55) return 'belly'; }   // the body's front
  return 'body';
}
const _bl = new THREE.Vector3(), _hn = new THREE.Vector3(), CHEEK_R = 0.09, _hgA = new THREE.Vector3(), _hgB = new THREE.Vector3();
const isHead = (part) => part === 'head' || part === 'cheek' || part === 'earL' || part === 'earR';
function isShown(o) { while (o) { if (!o.visible) return false; o = o.parent; } return true; }
function isInside(o, g) { while (o) { if (o === g) return true; o = o.parent; } return false; }
const _box = new THREE.Box3();
function looseRectsPx(loose) {
  return loose.map(g => { _box.setFromObject(g, true); const r = projectBox(_box, scene); return { x: r.x - 10, y: r.y - 10, width: r.width + 20, height: r.height + 20 }; });
}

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
  const tapped = game && part !== 'sign' ? gameTap(now()) : false;
  press = { sx: e.screenX, sy: e.screenY, cx: e.clientX, cy: e.clientY, t: now(), dragging: false, part, game: tapped,
    squeezeAt: part === 'cheek' && !tapped && !st.sign && !st.sleeping ? now() + 320 : 0 };
  wakeLoop();                                                       // a resting panda draws rarely
  samples.length = 0; shake.flips.length = 0; shake.x.leg = shake.y.leg = 0;
  interacted();
});

canvas.addEventListener('pointermove', (e) => {
  if (press && (e.buttons & 1)) {
    if (!press.dragging && Math.hypot(e.screenX - press.sx, e.screenY - press.sy) > 5) {
      press.dragging = true; st.held = true; st.falling = false; endLedge(); st.squeezing = false;
      if (game) {                                                  // picked up (or shaken) in a game: that ends it
        if (press.game && st.action?.name === 'catch') st.action = null;   // the jump this press began is called off
        endGame(false, true);
      }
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
  if (isHead(part) && !st.sleeping && !press) {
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
  if (st.squeezing) {                                                // let go of the cheeks
    st.squeezing = false; st.squishUntil = now() + 450; st.lastInteraction = now();
    say(pick(['Ohh, yanaklarım uyuştu! 😊', 'Yanaklarım kızardı!', 'Bırakma… şaka şaka 😄', 'Mıncık mıncık bitti mi?']), 2400);
    return;
  }
  if (p.dragging) {
    st.held = false;
    if (S?.behavior?.gravity) st.falling = true;
    api.invoke('pet:drag-end', clamp(st.vx, -40, 40));
    st.vx = 0;
    if (now() < st.dizzyUntil) say(pick(['Başım dönüyoor…', 'Dünya dönüyor mu?', 'Hiii… her yer dönüyor!', 'Lunapark mı burası?', 'Üç tane sen görüyorum…']), 2600);
    return;
  }
  if (p.game) { if (game?.kind === 'peek' && game.phase === 'cover') { game.score++; reveal(true); } return; }
  onClick(p.part);
}
canvas.addEventListener('pointerup', release);
canvas.addEventListener('pointercancel', release);
canvas.addEventListener('contextmenu', (e) => { e.preventDefault(); if (hitPanda(e.clientX, e.clientY)) { interacted(); api.invoke('pet:menu', { x: e.screenX, y: e.screenY }); } });
canvas.addEventListener('dblclick', (e) => { if (hitPanda(e.clientX, e.clientY)) api.invoke('pet:open-chat'); });
canvas.addEventListener('pointerleave', () => { canvas.classList.remove('over'); pet.over = false; });

function onClick(part) {
  const t = now();
  clicks = clicks.filter(c => t - c < 2500); clicks.push(t);
  if (st.sign) { dismissSign(true); return; }
  if (st.sleeping) return; // interacted() already woke it up
  if (clicks.length >= 7) { clicks = []; st.dizzyUntil = t + 3000; sounds.play('dizzy'); say('Çok gıdıklandım!', 2200); return; }
  if (touch(part, t)) return;
  if (part === 'head') { earWiggleUntil = t + 600; if (Math.random() < 0.25) say(pick(TOUCH_LINES.head), 2000); }
  const r = Math.random();
  if (r < 0.45) { happy(1000); sounds.play('giggle'); }
  else if (r < 0.7) { earWiggleUntil = t + 700; sounds.play('boop'); st.happyUntil = t + 700; }
  else if (r < 0.85) { doAction('wave'); }
  else { happy(900); sounds.play('squeak'); if (Math.random() < 0.5) say(pick(['Hı?', 'Selam!', 'Bambu var mı?', 'Hihi', 'Buradayım!', 'Beni mi çağırdın?', 'Dürttün mü beni? 😄', 'Pıt!', 'Efendim efendim!']), 1800); }
}

// ---------------------------------------------------------------------------------------------
// visitors (a bird flying by, a butterfly landing on the nose, snow in winter) and games. All of
// it is made up here, from the clock and chance: nothing is read from the system.
// ---------------------------------------------------------------------------------------------
function sprite(kind, { variant = 0, lane = null, step }) {
  const el = document.createElement('div');
  el.className = `p sprite ${kind}`; el.innerHTML = spriteMarkup(kind, variant); el.style.opacity = '0';
  fx.appendChild(el); particles++; needShape = true; wakeLoop();
  const [w, h] = SPRITE_SIZE[kind];
  const p = { el, sprite: kind, step, lane, w, h, x: -999, y: -999, flip: 1, rot: 0, sc: spriteScale(), ph: 0, t0: now(), last: now(), done: false, state: '' };
  live.push(p);
  return p;
}
const spriteScale = () => clamp(L.w / BODY_W, 0.6, 2);
const _vp = new THREE.Vector3();
function nodePx(node) { node.getWorldPosition(_vp); return worldToPx(_vp); }
// where the paws meet in front of the chest: between the two paws (the panda is symmetric)
function pawsPx() {
  if (!N?.Hand_R_Socket) return headTopPx();
  const r = nodePx(N.Hand_R_Socket), c = nodePx(N.Panda);
  return { x: c.x, y: r.y };
}
const pandaFree = () => !st.held && !st.falling && !st.walking && !st.sleeping && !st.sign && !st.hang && !st.ledge && st.status === 'idle' && !paused;

const VISIT_LINES = {
  caught: ['Yakaladım! 🐦', 'Hop! Minik bir dostum oldu', 'Merhaba kuşçuk!', 'Tüyleri gıdıklıyor 🤭'],
  free: ['Hadi uç bakalım, güle güle!', 'Selam söyle ailene! 👋', 'Uç kuşçuk, uç!'],
  missed: ['Hıh, kaçtı!', 'Bir dahaki sefere…', 'Kanatları olsaydı bende de…', 'Zaten yakalamak istemiyordum. Hıh.'],
  sneeze: ['Hapşuu! 🤧', 'Hap… hap… HAPŞU!', 'Hapşu! Pardon kelebek 😅'],
  snow: ['Kar yağıyor! ❄️', 'Kaaar! Dilimle yakalayacağım', 'Kar tanesi tadı… su gibi!'],
  brr: ['Brr! Dilim dondu 😄', 'Buz gibi! Atkım iyi ki var', 'Brrr… sıcak bir bambu çayı lazım'],
};

// one visitor, picked by the season
function visitor(kind) {
  if (!N || !pandaFree() || live.some(p => p.sprite)) return false;
  const m = new Date().getMonth();
  if (!kind) {
    const pool = ['bird', 'bird'];
    if (m >= 3 && m <= 9) pool.push('butterfly', 'butterfly');
    if (m === 11 || m <= 1) pool.push('snow', 'snow');
    kind = pick(pool);
  }
  if (kind === 'bird') birdVisit();
  else if (kind === 'butterfly') butterflyVisit();
  else snowfall();
  return true;
}

function birdVisit({ hunt = false } = {}) {
  const s = spriteScale(), W0 = window.innerWidth, head = headTopPx();
  const dir = Math.random() < 0.5 ? 1 : -1, end = dir > 0 ? W0 + 40 : -40;
  const base = clamp(head.y - (hunt ? rand(0, 160) : rand(25, 85)) * s, 30, head.y);
  const speed = (hunt ? rand(150, 240) : rand(110, 160)) * s;
  const b = sprite('bird', { variant: Math.floor(Math.random() * 3), lane: { x0: 0, y0: base - 40 * s, x1: W0, y1: base + 40 * s }, step: (p, t, dt) => {
    p.ph += dt * (p.state === 'held' ? 2 : p.state === '' ? 15 : 28);
    if (p.state === '') {
      if (p.x < -900) p.x = -dir * 40 + (dir > 0 ? 0 : W0);
      p.x += dir * speed * dt; p.y = base + 10 * s * Math.sin((t - p.t0) / 240); p.flip = dir;
      if (dir > 0 ? p.x > end : p.x < end) p.done = true;
    } else if (p.state === 'held') {
      // something else took over the paws (a notice, a dance, a game): let it go
      if (st.action?.name !== 'catch' || st.catch?.bird !== p) { letGo(p, 'free'); return; }
      const c = pawsPx(); p.x = c.x; p.y = c.y - 8 * s; p.flip = p.flip || 1;
    } else {                                           // 'flee' (fast) or 'free' (let go): up and away
      p.vy = (p.vy ?? -40 * s) - 480 * s * dt;
      p.x += p.away * (p.state === 'flee' ? 270 : 150) * s * dt; p.y += p.vy * dt; p.flip = p.away;
      if (p.y < -50 || p.x < -60 || p.x > W0 + 60) p.done = true;
    }
  } });
  b.hunt = hunt;
  return b;
}
function letGo(bird, state) {
  if (!bird || bird.done) return;
  bird.state = state; bird.away = bird.flip || (Math.random() < 0.5 ? 1 : -1); bird.vy = null;
  bird.lane = { x0: 0, y0: 0, x1: window.innerWidth, y1: Math.max(bird.y + 40, bird.lane?.y1 ?? 0) };
}

function butterflyVisit() {
  const s = spriteScale(), W0 = window.innerWidth, head = headTopPx(), nose = N.Nose ? nodePx(N.Nose) : head;
  const dir = Math.random() < 0.5 ? 1 : -1, sx = dir > 0 ? -30 : W0 + 30, sy = head.y - rand(10, 70) * s;
  return sprite('butterfly', { lane: { x0: Math.min(sx, nose.x) - 40, y0: Math.min(sy, nose.y) - 60 * s, x1: Math.max(sx, nose.x) + 40, y1: nose.y + 40 * s }, step: (p, t, dt) => {
    const age = t - p.t0;
    if (p.x < -900) { p.x = sx; p.y = sy; }
    if (p.state === '') {                              // fluttering in toward the nose
      const n = N.Nose ? nodePx(N.Nose) : headTopPx(), dx = n.x - p.x, dy = n.y - 6 * s - p.y, d = Math.hypot(dx, dy);
      const v = 85 * s * dt;
      p.x += dx / d * Math.min(v, d) + Math.sin(age / 180) * 30 * s * dt; p.y += dy / d * Math.min(v, d) + Math.cos(age / 130) * 45 * s * dt;
      p.ph += dt * 16; p.flip = 1; p.rot = 8 * Math.sin(age / 200);
      if (d < 5 * s || age > 9000) { p.state = 'perch'; p.since = t; sounds.play('pop'); }
      if (!pandaFree()) { p.state = 'off'; p.since = t; }
    } else if (p.state === 'perch') {                  // on the nose, wings slowly opening and closing
      const n = N.Nose ? nodePx(N.Nose) : headTopPx(); p.x = n.x; p.y = n.y - 6 * s; p.rot = 0;
      p.ph += dt * 3.5;
      if (t - p.since > 2400 && !st.action) { startAction('sneeze', 1100); setTimeout(() => { sounds.play('squeak'); squash = Math.max(squash, 0.5); say(pick(VISIT_LINES.sneeze), 2000); }, 480); p.state = 'wait'; }
      if (!pandaFree()) { p.state = 'off'; p.since = t; }
    } else if (p.state === 'wait') {                   // the sneeze blows it off
      const n = N.Nose ? nodePx(N.Nose) : headTopPx(); p.x = n.x; p.y = n.y - 6 * s;
      if (st.action?.name !== 'sneeze' || now() - st.action.start > 520) { p.state = 'off'; p.since = t; p.vx = (Math.random() < 0.5 ? -1 : 1) * 90 * s; p.lane = { ...p.lane, y0: 0 }; }
    } else {                                           // off, up and away
      p.ph += dt * 20; p.x += (p.vx ?? 60 * s) * dt + Math.sin(age / 150) * 40 * s * dt; p.y -= 70 * s * dt;
      p.lane = { x0: 0, y0: 0, x1: W0, y1: p.lane?.y1 ?? window.innerHeight };
      if (p.y < -40 || p.x < -50 || p.x > W0 + 50) p.done = true;
    }
  } });
}

function snowfall() {
  const W0 = window.innerWidth, s = spriteScale();
  for (let i = 0; i < 22; i++) {
    physParticle('snow', { x: rand(10, W0 - 10), y: rand(-40, -8), vx: rand(-12, 12), vy: rand(25, 55) * s, g: 14 * s, drag: 0.15, flutter: rand(14, 34), life: rand(5200, 7600), delay: rand(0, 3000), text: pick(['❄', '•', '•']) });
  }
  startAction('snow', 4600);
  say(pick(VISIT_LINES.snow), 2400);
  setTimeout(() => { if (st.action?.name === 'snow') say(pick(VISIT_LINES.brr), 2400); }, 3700);
}

// The panda notices visitors: it looks at a bird going by and, now and then, jumps for it.
function watchVisitors(ms) {
  const head = headTopPx(), s = spriteScale();
  for (const p of live) {
    if (!p.sprite || p.done) continue;
    if (p.sprite === 'bird' && p.state === '') {
      if (pandaFree() && !st.action) { st.look = { y: clamp((p.x - head.x) / (230 * s), -0.55, 0.55), z: 0, x: -0.16 }; st.nextLook = ms + 900; }
      const dx = p.x - head.x, coming = Math.sign(dx) !== Math.sign(p.flip);
      if (!game && !p.tried && coming && Math.abs(dx) < 95 * s && pandaFree() && !st.action) {
        p.tried = true;
        if (Math.random() < 0.8) reach(p, 0.5);
      }
    } else if (p.sprite === 'ball' && p.state === '' && pandaFree()) {
      st.look = { y: clamp((p.x - head.x) / (260 * s), -0.4, 0.4), z: 0, x: clamp((p.y - head.y) / (900 * s), -0.28, 0) }; st.nextLook = ms + 900;
    } else if (p.sprite === 'butterfly' && p.state !== 'off' && pandaFree() && !st.action) {
      st.look = { y: clamp((p.x - head.x) / (260 * s), -0.4, 0.4), z: 0, x: p.state === 'perch' ? 0.1 : -0.08 }; st.nextLook = ms + 900;
    }
  }
  if (game) gameTick(ms);
}
// a jump for a bird: caught (chance) or it gets away
function reach(bird, chance) {
  st.catch = { bird, ok: !!bird && Math.random() < chance, done: false, held: false };
  startAction('catch', 760);
  hopUp(bird ? 2.3 : 2.0, 80); sounds.play('whoosh');
}
// called from animate each frame while reaching: the moment the paws are up
function catchMoment(ms) {
  const c = st.catch; if (!c) return;
  if (st.action?.name !== 'catch') { st.catch = null; if (c.held) letGo(c.bird, 'free'); return; }   // cut short
  if (c.done || ms - st.action.start < 300) return;
  c.done = true;
  const b = c.bird, s = spriteScale(), head = headTopPx();
  if (!b || b.done || b.state !== '') return;
  if (c.ok && Math.abs(b.x - head.x) < 120 * s) {
    b.state = 'held'; c.held = true; st.action.dur = game ? 1500 : 2600;
    sounds.play('giggle'); heart(); setTimeout(heart, 220);
    if (game) { game.score++; say(`${game.score} 🐦`, 900); } else say(pick(VISIT_LINES.caught), 2000);
  } else {
    letGo(b, 'flee'); mark('!'); sounds.play('boop');
    if (!game && Math.random() < 0.7) setTimeout(() => say(pick(VISIT_LINES.missed), 2000), 300);
  }
}
function actionEnded(name) {
  if (name === 'catch' && st.catch) {
    const c = st.catch; st.catch = null;
    if (c.held) { letGo(c.bird, 'free'); heart(); if (!game && Math.random() < 0.6) say(pick(VISIT_LINES.free), 2000); }
  }
}

// ---- games: played by clicking the panda ----------------------------------------------------
let game = null;
const GAMES = {
  ball: { name: 'Top sektirme', intro: 'Top sektirelim! Top kafama düşerken bana tıkla, zıplayıp kafa atayım 🏐 Bitirmek için beni salla.' },
  birds: { name: 'Kuş avı', intro: 'Kuş avı! Bir kuş tepemden geçerken bana tıkla, zıplayıp yakalayayım 🐦 Bitirmek için beni salla.' },
  peek: { name: 'Ce-ee', intro: 'Ce-ee oynayalım! Gözlerimi kapatınca bana tıkla, beni bul 🙈 Bitirmek için beni salla.' },
};
const best = (k) => Number(localStorage.getItem(`pofuduk-best-${k}`) || 0);
function startGame(kind) {
  if (!GAMES[kind] || !N || S?.behavior?.games === false) return;
  endGame(true);
  if (st.sleeping) wake(false);
  if (st.walking) api.invoke('pet:stop-walk');
  if (st.sign) dismissSign(false);
  endLedge(); st.action = null; st.catch = null;
  game = { kind, start: now(), score: 0, round: 0, phase: 'intro', next: now() + 2600, tapAt: -1e9 };
  say(GAMES[kind].intro, 4200); sounds.play('approval');
  if (kind === 'birds') game.until = now() + 2600 + 30000;
}
// quiet: no words (the game gave way to something else); stopped: the user grabbed or shook the
// panda to end it, which it says at once, while still held
function endGame(quiet, stopped = false) {
  const g = game; if (!g) return;
  game = null;
  // the ball goes; the game's birds still flying by fly off, so nothing looks like it goes on
  for (const p of live) { if (p.sprite === 'ball') p.done = true; else if (p.hunt && p.state === '') letGo(p, 'flee'); }
  if (quiet) return;
  const key = g.kind, old = best(key), rec = g.score > old;
  if (rec) localStorage.setItem(`pofuduk-best-${key}`, String(g.score));
  const unit = { ball: 'kere sektirdik', birds: 'kuş yakaladık', peek: 'kere beni buldun' }[key];
  const score = `${g.score} ${unit}! ${rec && old > 0 ? 'Yeni rekor! 🏆' : rec ? '🎉' : `(rekor: ${old})`}`;
  if (stopped) { say(g.score === 0 ? 'Tamam, oyunu bitirdik 👋' : `Oyun bitti! ${score}`, 2600); return; }
  const line = g.score === 0 ? pick(['Olsun, bir daha oynarız! 😄', 'Isınma turuydu bu 😅']) : score;
  setTimeout(() => say(line, 3600), 500);
  if (g.score >= 5 || (rec && old > 0)) { setTimeout(() => confetti(30), 500); happy(1800); }
}
// a click on the panda during a game; true when the game took it
function gameTap(ms) {
  const g = game; if (!g) return false;
  g.tapAt = ms; st.lastInteraction = ms;
  if (g.kind === 'ball') { hopUp(2.2, 60); sounds.play('whoosh'); return true; }
  if (g.kind === 'birds') {
    if (st.action) return true;
    const head = headTopPx(), s = spriteScale();
    const b = live.find(p => p.sprite === 'bird' && p.state === '' && Math.abs(p.x + p.flip * 60 * s - head.x) < 85 * s && p.y > head.y - 175 * s);
    reach(b || null, 1);
    return true;
  }
  if (g.kind === 'peek') return true;          // counted when the button comes up (see release): a grab is not a find
  return false;
}
function reveal(found) {
  const g = game; if (!g) return;
  g.phase = 'open'; g.next = now() + rand(1400, 2200);
  sounds.play('giggle'); happy(1100); heart(); if (found) setTimeout(heart, 200);
  say(found ? pick(['Ce-ee! 😄', 'Buldun beni!', 'Ce-eee! Hihi']) : pick(['Ce-ee! Bulamadın 😜', 'Buradayım! Ce-ee!']), 1300);
}
function gameTick(ms) {
  const g = game;
  if (st.held || st.sleeping || st.sign || st.hang || st.status !== 'idle' || paused) { endGame(true); return; }
  if (g.phase === 'intro') { if (ms < g.next) return; g.phase = 'play'; g.next = ms; }
  if (g.kind === 'peek') {
    if (g.phase === 'cover' && ms > g.next) reveal(false);
    else if ((g.phase === 'play' || g.phase === 'open') && ms > g.next) {
      if (g.round >= 5) { endGame(false); return; }
      g.round++; g.phase = 'cover'; g.next = ms + rand(1600, 3600); sounds.play('boop');
    }
  } else if (g.kind === 'birds') {
    if (ms > g.until) { if (!st.action) endGame(false); return; }
    if (ms > g.next) { g.next = ms + rand(1300, 2300); birdVisit({ hunt: true }); }
  } else if (g.kind === 'ball') {
    if (g.phase === 'play' && !live.some(p => p.sprite === 'ball')) { g.phase = 'ball'; dropBall(); }
  }
}
function dropBall() {
  const s = spriteScale(), W0 = window.innerWidth;
  let g = 640 * s, vx = 0, vy = 0;
  sprite('ball', { lane: { x0: 0, y0: 0, x1: W0, y1: groundPx() + 4 }, step: (p, t, dt) => {
    const head = headTopPx(), r = 18 * s;
    if (p.x < -900) { p.x = head.x + rand(-14, 14) * s; p.y = -r; }
    vy += g * dt; p.x += vx * dt; p.y += vy * dt; p.ph += (vx / (r || 1)) * dt + dt * 2;
    if (p.x < r || p.x > W0 - r) { vx = -vx * 0.8; p.x = clamp(p.x, r, W0 - r); }
    if (p.state === '' && vy > 0 && p.y + r >= head.y - 2 * s && p.y < head.y + 30 * s) {
      if (Math.abs(p.x - head.x) > 70 * s) p.state = 'lost';                  // missed the head
      else if (now() - (game?.tapAt ?? -1e9) < 650) {                       // a header
        vy = -Math.sqrt(2 * g * Math.max(90 * s, head.y - 40 * s)); vx = rand(-45, 45) * s + (head.x - p.x) * 0.9;
        g *= 1.035; squash = Math.max(squash, 0.3); sounds.play('boop');
        if (game) { game.score++; if (game.score % 5 === 0) say(pick(['Harika gidiyoruz!', `${game.score}! Durmak yok!`, 'Futbolcu olacakmışım 😎']), 1500); else say(String(game.score), 600); }
      } else {                                                               // bonk
        vy = -240 * s; vx = (p.x >= head.x ? 1 : -1) * 150 * s; p.state = 'lost';
        sounds.play('land'); st.dizzyUntil = now() + 1500; squash = Math.max(squash, 0.6); say('Bonk! 😵', 1200);
      }
    }
    if (p.state === 'lost') {
      const floor = groundPx() - r;
      if (p.y > floor) { p.y = floor; vy = Math.abs(vy) > 120 * s ? -vy * 0.45 : 0; vx *= 0.7; if (!vy) { p.state = 'rest'; p.since = t; } }
    }
    if (p.state === 'rest') { vy = 0; vx *= 0.9; if (t - p.since > 900) { p.done = true; if (game?.kind === 'ball') endGame(false); } }
  } });
}

const TOUCH_LINES = {
  head: ['Başımı okşamana bayılıyorum', 'Hı? Buradayım!', 'Tepem kaşınıyordu, sağ ol!'],
  cheek: ['Yanaklarım! 😳', 'Mıncık mıncık…', 'Hıh! …tamam, biraz daha sıkabilirsin.', 'Yanaklarım pamuk gibi, biliyorum 😌', 'Pıt!'],
  belly: ['Hihi, göbeğim!', 'Gıdıklanıyorum! 🤭', 'Göbeğim bambu dolu, dikkat!', 'Davul gibi, değil mi? Dum dum!', 'Az önce yemek yedim ama…'],
  foot: ['Hahaha, ayaklarım olmaz!', 'Gıdı gıdı! Dur, dur! 😆', 'Ayak tabanlarım çok hassas!', 'Hiii, pes ediyorum!'],
  ear: ['Kulağım çınladı!', 'Bir şey mi fısıldadın?', 'Kulaklarım yumuşacık, değil mi?'],
  paw: ['Çak bir beşlik! ✋', 'Patiler havaya!', 'Beşlik! Bir daha!'],
};
const touchSaid = {};
const CLIMB_LINES = {
  hang: ['Hıh! Yakaladım!', 'Az kalsın…', 'Bu pencere ne kadar yüksekmiş!', 'Tutundum, tutundum!', 'Bambu gücü!'],
  pull: ['Hıııınk… hop!', 'Ve… yukarı!', 'Biraz daha…'],
  slip: ['Ayy! Kaydım 😅', 'Bir dahakine!', 'Pati kaydı, ben iyiyim!', 'Pencere yağlıymış galiba…'],
};
// A touch on one part of the panda: true when it answered (the cheeks, the belly, a foot, an ear, a paw).
function touch(part, t) {
  let key = part;
  switch (part) {
    case 'cheek': st.squishUntil = t + 900; sounds.play('squeak'); if (Math.random() < 0.5) heart(); break;
    case 'belly': st.bellyUntil = t + 1500; sounds.play('giggle'); break;
    case 'foot': st.tickleUntil = t + 1800; sounds.play('giggle'); break;
    case 'earL': case 'earR': key = 'ear'; earWiggleUntil = t + 900; st.earTug = part === 'earL' ? 1 : -1; sounds.play('boop'); break;
    case 'pawL': case 'pawR':
      if (st.action || st.ledge || st.walking) return false;
      key = 'paw'; st.fiveSide = part === 'pawL' ? 'L' : 'R'; st.fiveClapped = false; startAction('five', 1300); break;
    default: return false;
  }
  // a word now and then, not on every touch
  if (Math.random() < 0.5 || t - (touchSaid[key] || 0) > 40000) { touchSaid[key] = t; setTimeout(() => { if (!st.sign && !st.sleeping) say(pick(TOUCH_LINES[key]), 2300); }, key === 'paw' ? 600 : 150); }
  st.lastInteraction = t;
  return true;
}

// ---------------------------------------------------------------------------------------------
// messages from the main process
// ---------------------------------------------------------------------------------------------
api.on('pet:command', (m) => {
  if (!m || typeof m !== 'object') return;
  wakeLoop();
  switch (m.type) {
    case 'pause': {
      paused = !!m.on; clearTimeout(loopTimer);
      if (!paused) { last = now(); st.lastInteraction = now(); schedule(); }
      break;
    }
    case 'status': {
      const prev = st.status; st.status = m.status;
      if (m.status !== 'idle') { wake(false); endLedge(); if (st.walking) api.invoke('pet:stop-walk'); }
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
    case 'notice': notice(m); break;
    case 'make-icon': makeIcon(); break;
  }
});
api.on('pet:event', (m) => {
  if (m?.type !== 'viewport') wakeLoop();
  if (m.type === 'viewport') {
    if (m.seat === 'window' && VP.seat !== 'window') st.seatLeaveAt = now() + rand(70000, 160000) * activityScale();
    Object.assign(VP, { l: m.l, t: m.t, r: m.r, b: m.b, ledge: !!m.ledge, seat: m.seat || null });
    if (bubbleVisible) positionBubble();
    return;
  }
  if (m.type === 'leap') {
    // jumping onto (or off) a window: crouch, fly with the legs dangling, land
    if (m.on) { endLedge(); st.action = null; squash = Math.max(squash, 0.7); if (m.dir) st.walkDir = m.dir; sounds.play('whoosh'); }
    st.falling = !!m.on; st.hang = null;
    return;
  }
  if (m.type === 'hang') {
    const t = now();
    if (m.on && !st.hang) {                                   // caught the edge
      st.hang = { since: t, pullAt: 0, pullMs: 0, nextPuff: t + 500 };
      sounds.play('pop'); squash = Math.max(squash, 0.25);
      if (Math.random() < 0.6) say(pick(CLIMB_LINES.hang), 1800);
    }
    if (m.on && m.pull && st.hang) { st.hang.pullAt = t; st.hang.pullMs = m.pull; sounds.play('squeak'); if (Math.random() < 0.4) say(pick(CLIMB_LINES.pull), 1400); }
    if (!m.on) { st.hang = null; if (m.slip) { sounds.play('whoosh'); say(pick(CLIMB_LINES.slip), 2200); } }
    st.lastInteraction = t;
    return;
  }
  if (m.type === 'walk') {
    st.walking = !!m.walking; if (m.dir) st.walkDir = m.dir;
    if (st.walking) endLedge();
  } else if (m.type === 'land') {
    st.falling = false;
    if (m.hard) { squash = 1; sounds.play('land'); }
    // landed on a window's edge or dropped onto the panel: plop down on the edge (on a window
    // most of the time, that is what it went up there for)
    if (VP.ledge && !st.sleeping && !st.sign && st.status === 'idle' && Math.random() < (m.seat ? 0.8 : 0.35)) setTimeout(() => { if (!st.held && !st.walking && !st.action && !st.falling) sitOnLedge(); }, m.hard ? 900 : 600);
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
  S = s; sounds.setSettings(s);
  if (outlineMat) outlineMat.visible = s.appearance.outline !== false;
  if (N) applyAccessory();
  if (s.sounds.taskDone === 'custom' && s.sounds.customTaskDoneFile) {
    const bytes = await api.invoke('sound:custom');
    if (bytes && !bytes.error) sounds.loadCustom(bytes, s.sounds.customTaskDoneFile);
  }
}

// ---------------------------------------------------------------------------------------------
// main loop
// ---------------------------------------------------------------------------------------------
let last = now(), loopTimer = null, frames = 0, paused = false;
let lastDraw = -1e9, nextAt = 0, tickPending = false, prevTick = 0;
const refresh = refreshPeriod();
// ts: the display tick this frame is drawn on (see pacing.js)
// While a ball or a bird sets the pace, only they need every frame: the panda is drawn at the
// active rate (it looks as smooth as any other time it moves), the frames between move just the
// sprites on top. Such a frame costs about a fifth of one that draws the panda (measured: a
// sprite moved 60 times a second added ~2.5% of a core, a drawn frame ~0.2% each).
let lastRender = -1e9, renderEvery = 0, draws = 0;
function frame(ts = now()) {
  const t = now(); const dt = Math.min(0.1, Math.max(0, ts - last) / 1000); last = ts; lastDraw = ts;
  animate(dt);
  const drew = !renderEvery || ts - lastRender >= renderEvery;
  if (drew) { renderer.render(scene, camera); lastRender = ts; draws++; }
  if (live.length) updateParticles();
  if (bubbleVisible) positionBubble();
  updateShape(false);
  if (INPUT_MASK && drew) updateInputMask(t);                     // it reads back what was just drawn
  frames++;
  schedule();
}
function schedule() {
  if (paused) return;
  const [active, idle, sleep, rest, play] = settingsFps();
  // dangling legs swing slowly: between the idle and the active rate is smooth enough
  const t = now(), moving = isActive(), resting = !moving && isResting(t);
  const fps = resting ? rest : moving ? (fastSprites() ? play : active) : st.sleeping ? sleep : st.ledge ? Math.round((active + idle) / 2) : idle;
  // the panda at the active rate: draw when that much has passed, less most of a frame for jitter
  renderEvery = fps === play && play > active ? 1000 / active - 750 / fps : 0;
  let at = lastDraw + 1000 / fps;
  // resting, only breathing shows: few frames, but one right when the next blink or glance is due
  if (resting) at = Math.max(lastDraw + 12, Math.min(at, st.nextBlink, st.nextLook));
  nextAt = at;
  clearTimeout(loopTimer);
  loopTimer = setTimeout(watchTicks, sleepFor(t, at));
}
function watchTicks() {
  loopTimer = null;
  if (!tickPending && !paused) { tickPending = true; prevTick = 0; requestAnimationFrame(tick); }
}
function tick(ts) {
  tickPending = false;
  if (paused) return;
  if (prevTick) refresh.add(ts - prevTick, ts);                     // back-to-back ticks: one refresh apart
  if (isDue(ts, nextAt, refresh.value)) {
    prevTick = 0; frame(ts);
    if (refresh.stale(ts)) requestAnimationFrame((t2) => refresh.add(t2 - ts, t2));
  } else { prevTick = ts; tickPending = true; requestAnimationFrame(tick); }
}
// Something started (a click, a message, a visitor) while the panda rested, with the next frame
// up to ~120 ms away: draw on the next tick instead, so it reacts at once.
function wakeLoop() {
  if (paused || nextAt - now() < 34) return;
  nextAt = now(); clearTimeout(loopTimer); watchTicks();
}
function bubbleAnchorPx() {
  const h = headTopPx();
  if (N?.Sign?.visible && SIGN.ok) {
    const v = new THREE.Vector3(SIGN.x, SIGN.top, SIGN.z); N.Sign.localToWorld(v); v.project(camera);
    h.y = Math.min(h.y, L.y + (1 - v.y) / 2 * L.h);
  }
  return h;
}
function positionBubble() {
  // above the head (or the raised sign), kept inside the on-screen part of the window; the
  // tail points at the head
  const head = bubbleAnchorPx();
  const l = VP.l + 6, r = Math.min(window.innerWidth, VP.r) - 6;
  const maxW = `${Math.max(140, Math.min(290, r - l))}px`;
  if (bubbleEl.style.maxWidth !== maxW) bubbleEl.style.maxWidth = maxW;
  // the laid-out size, not getBoundingClientRect(): that one is scaled by the pop-in (40% at
  // first), so the bubble was placed too low and jumped up when it was next placed. The size is
  // in the key: a late font or a new page re-places it too.
  const w = bubbleEl.offsetWidth, h = bubbleEl.offsetHeight;
  const key = `${Math.round(head.x)},${Math.round(head.y)},${l},${r},${VP.t},${w},${h}`;
  if (key === bubbleKey) return;
  bubbleKey = key;
  const x = Math.round(clamp(head.x - w / 2, l, Math.max(l, r - w)));
  const y = Math.round(Math.max(VP.t + 4, head.y - 14 - h));
  bubbleBox = { x, y, width: w, height: h };
  bubbleEl.style.left = `${x}px`; bubbleEl.style.top = `${y}px`;
  bubbleEl.style.setProperty('--tail', `${Math.round(clamp(head.x - x, 18, w - 18))}px`);
}

async function start() {
  const state = await api.invoke('app:state');
  S = state.settings; sounds.setSettings(S);
  HIT_MODE = !!state.platform && state.platform !== 'linux';
  INPUT_MASK = state.platform === 'linux';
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
  addSignPole();
  makeTeaCup();
  signTex = new SignTexture(N.Sign_FaceMesh);
  await document.fonts.load('900 40px Nunito').catch(() => {});
  wardrobe = new Wardrobe({ nodes: N, scene, outlineMat });
  document.body.dataset.head = JSON.stringify(wardrobe.shape());     // for checks
  applyAccessory();
  if (S.sounds.taskDone === 'custom') applySettings(S);
  document.body.dataset.model = loaded.source;
  frame();
  updateShape(true);
  setInterval(lifeTick, 1000);
  setTimeout(() => { if (!st.sleeping) { say(pick(['Merhaba! Ben ' + S.general.name + ' 🐼', 'Selam! Buradayım 🎋', 'Pofi geldi!']), 3200); happy(1200); } }, 900);
  if (state.busy) st.status = 'working';
  window.__pofuduk = { st, doAction, celebrate, say, sounds, frames: () => frames, draws: () => draws, source: loaded.source, debug: { THREE, camera, N, VP, L, SIGN, SIGN_ARM, shape: () => lastShape, game: () => game && { kind: game.kind, phase: game.phase, score: game.score }, pace: () => ({ active: isActive(), resting: isResting(now()), earV: earSpring.v, look: { ...lookCur }, want: { ...st.look }, W: Object.fromEntries(Object.entries(W).filter(([, v]) => v > 0.001)) }) } };
}

document.addEventListener('visibilitychange', () => { if (!document.hidden) { last = now(); schedule(); } else clearTimeout(loopTimer); });
start().catch((e) => console.error('pet start failed', e));
