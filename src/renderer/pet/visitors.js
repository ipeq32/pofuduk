// Little visitors drawn over the panda: a bird, a butterfly, a ball. Plain SVG in the particle
// layer, in the same cartoon style (dark outline, flat colours). Each one has a moving part the
// frame loop sets (the wing, the wings, the spin), so nothing here runs on its own timer.

const INK = '#2b2228';

const BIRDS = [
  { body: '#8ecdf0', belly: '#e9f6fd', wing: '#5fa9d8' },     // blue tit-ish
  { body: '#f6c454', belly: '#fff3cf', wing: '#e39a2d' },     // canary
  { body: '#f08f8f', belly: '#ffe3e0', wing: '#d56565' },     // robin-ish
];

// a round little bird facing right; the wing turns about its shoulder (14, 15)
function bird(c) {
  return `<svg viewBox="0 0 44 36" width="44" height="36" overflow="visible">
    <path d="M6 19 L0 15 L1 23 Z" fill="${c.wing}" stroke="${INK}" stroke-width="1.6" stroke-linejoin="round"/>
    <ellipse cx="20" cy="19" rx="15" ry="13" fill="${c.body}" stroke="${INK}" stroke-width="1.8"/>
    <ellipse cx="23" cy="24" rx="9" ry="6.5" fill="${c.belly}"/>
    <path d="M34 17 L41 19.5 L34 22 Z" fill="#f4a53b" stroke="${INK}" stroke-width="1.4" stroke-linejoin="round"/>
    <circle cx="28" cy="14.5" r="2.3" fill="${INK}"/><circle cx="28.8" cy="13.7" r="0.8" fill="#fff"/>
    <ellipse cx="30" cy="20" rx="2.2" ry="1.3" fill="#f7a8b8" opacity="0.8"/>
    <g class="wing"><path d="M14 15 C10 4 22 2 24 10 C25 15 20 19 14 15 Z" fill="${c.wing}" stroke="${INK}" stroke-width="1.6" stroke-linejoin="round"/></g>
  </svg>`;
}

// a butterfly seen from above-front; each wing pair is a group that squeezes toward the body (x = 22)
function butterfly() {
  const wing = (side) => `<g class="w${side}">
      <path d="M22 18 C${side === 'l' ? '8 2 0 8 4 16 C6 20 14 20 22 18' : '36 2 44 8 40 16 C38 20 30 20 22 18'} Z" fill="#f6a5c0" stroke="${INK}" stroke-width="1.5"/>
      <path d="M22 19 C${side === 'l' ? '12 22 8 30 14 32 C18 33 21 26 22 19' : '32 22 36 30 30 32 C26 33 23 26 22 19'} Z" fill="#ffd166" stroke="${INK}" stroke-width="1.5"/>
      <circle cx="${side === 'l' ? 11 : 33}" cy="12" r="2.2" fill="#fff" opacity="0.85"/>
    </g>`;
  return `<svg viewBox="0 0 44 36" width="44" height="36" overflow="visible">
    ${wing('l')}${wing('r')}
    <ellipse cx="22" cy="20" rx="2.4" ry="8" fill="${INK}"/>
    <path d="M21 12 C19 7 17 6 15 5 M23 12 C25 7 27 6 29 5" stroke="${INK}" stroke-width="1.3" fill="none" stroke-linecap="round"/>
  </svg>`;
}

// a beach ball; the stripes group spins
function ball() {
  return `<svg viewBox="0 0 40 40" width="40" height="40" overflow="visible">
    <circle cx="20" cy="20" r="18" fill="#fffdf8"/>
    <g class="spin">
      <path d="M20 2 A18 18 0 0 1 35.6 11 L20 20 Z" fill="#f05a6e"/>
      <path d="M35.6 29 A18 18 0 0 1 20 38 L20 20 Z" fill="#4aa8e8"/>
      <path d="M4.4 29 A18 18 0 0 1 4.4 11 L20 20 Z" fill="#ffcf4a"/>
    </g>
    <circle cx="20" cy="20" r="4" fill="#fffdf8" stroke="${INK}" stroke-width="1.2"/>
    <circle cx="20" cy="20" r="18" fill="none" stroke="${INK}" stroke-width="2"/>
    <ellipse cx="13" cy="11" rx="4" ry="2.4" fill="#fff" opacity="0.6" transform="rotate(-35 13 11)"/>
  </svg>`;
}

export const SIZE = { bird: [44, 36], butterfly: [44, 36], ball: [40, 40] };

export function spriteMarkup(kind, variant = 0) {
  if (kind === 'bird') return bird(BIRDS[variant % BIRDS.length]);
  if (kind === 'butterfly') return butterfly();
  return ball();
}

// the moving parts: k is the flap/spin phase
export function pose(el, kind, k) {
  if (kind === 'bird') {
    const w = el._wing ||= el.querySelector('.wing');
    w?.setAttribute('transform', `rotate(${(-38 * Math.max(0, Math.sin(k))).toFixed(1)} 14 15)`);
  } else if (kind === 'butterfly') {
    const s = (0.35 + 0.65 * Math.abs(Math.cos(k))).toFixed(3);
    (el._wl ||= el.querySelector('.wl'))?.setAttribute('transform', `translate(22 0) scale(${s} 1) translate(-22 0)`);
    (el._wr ||= el.querySelector('.wr'))?.setAttribute('transform', `translate(22 0) scale(${s} 1) translate(-22 0)`);
  } else {
    (el._spin ||= el.querySelector('.spin'))?.setAttribute('transform', `rotate(${(k * 57.3 % 360).toFixed(1)} 20 20)`);
  }
}
