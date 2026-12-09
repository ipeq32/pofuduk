// Where on the other windows' top edges the panda can sit. Pure geometry, no Electron.
//
// wins: visible windows, front-most first, in screen DIPs: [{ id, x, y, w, h, full? }]
// displays: [{ bounds, workArea }]
// size: { pw, ph } the room the panda needs: its width, and its height above the feet
//
// A seat is a window's top edge where the panda's whole box, sitting there, is
//   - inside one display's work area (so not on a maximised or fullscreen window),
//   - not covered by any window in front of that window (the edge itself included).
// Each seat lists the ranges its centre x can take: [{ id, y, ranges: [[from, to], …], win }].

function subtract(ranges, a, b) {
  const out = [];
  for (const [f, t] of ranges) {
    if (b <= f || a >= t) { out.push([f, t]); continue; }
    if (a > f) out.push([f, a]);
    if (b < t) out.push([b, t]);
  }
  return out;
}

function displayAt(displays, x, y) {
  return displays.find(d => x >= d.bounds.x && x < d.bounds.x + d.bounds.width && y >= d.bounds.y && y < d.bounds.y + d.bounds.height) || null;
}

function seatsFrom(wins, displays, { pw, ph }, minRange = 8) {
  const seats = [];
  for (let i = 0; i < wins.length; i++) {
    const w = wins[i], y = Math.round(w.y);
    const d = displayAt(displays, w.x + w.w / 2, y + 1);
    if (!d) continue;
    const b = d.bounds, wa = d.workArea;
    if (w.full || (w.x <= b.x && w.y <= b.y && w.x + w.w >= b.x + b.width && w.y + w.h >= b.y + b.height)) continue;
    if (y - ph < wa.y || y > wa.y + wa.height - 40) continue;       // no room above, or down at the panel
    let ranges = [[Math.max(w.x, wa.x) + pw / 2, Math.min(w.x + w.w, wa.x + wa.width) - pw / 2]];
    if (ranges[0][1] - ranges[0][0] < 0) continue;
    for (let j = 0; j < i && ranges.length; j++) {
      const f = wins[j];
      if (f.y >= y + 2 || f.y + f.h <= y - ph) continue;             // not in the band the panda would take
      ranges = subtract(ranges, f.x - pw / 2, f.x + f.w + pw / 2);
    }
    ranges = ranges.filter(([f, t]) => t - f >= minRange);
    if (ranges.length) seats.push({ id: w.id, y, ranges, win: { x: w.x, y: w.y, w: w.w, h: w.h } });
  }
  return seats;
}

// the seat range holding centre x (with some slack), if any
function seatAt(seats, cx, feetY, { dy = 3, dx = 0 } = {}) {
  for (const s of seats) {
    if (Math.abs(s.y - feetY) > dy) continue;
    for (const r of s.ranges) if (cx >= r[0] - dx && cx <= r[1] + dx) return { seat: s, range: r };
  }
  return null;
}

// first seat the feet cross falling from y0 to y1 (y grows downwards) at centre x
function seatCrossed(seats, cx, y0, y1) {
  let best = null;
  for (const s of seats) {
    if (s.y < y0 || s.y > y1) continue;
    if (!s.ranges.some(r => cx >= r[0] && cx <= r[1])) continue;
    if (!best || s.y < best.y) best = s;
  }
  return best;
}

module.exports = { seatsFrom, seatAt, seatCrossed, subtract, displayAt };
