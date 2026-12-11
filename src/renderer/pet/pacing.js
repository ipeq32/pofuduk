// Frame pacing for the pet page. A frame is drawn on a display refresh tick (the timestamp
// requestAnimationFrame passes): the tick nearest to the time it is due. Every frame then lasts
// the same whole number of refreshes, the number closest to the frame rate asked for: 60 fps is
// 60 on a 60, 120 or 180 Hz display, 72 on 144 Hz, 55 on 165 Hz, 75 on 75 Hz. (The first tick
// at or after the due time gave 48 on 144 Hz and 37.5 on 75 Hz.) Before, a timer ran for the frame
// interval less 4 ms and the frame waited for the next tick after it: at 30 fps the gaps went
// from 30 to 45 ms, which shows on anything that moves steadily (a bird going by, the ball).

export const SLACK = 2;        // ms: at least this early still counts (timestamp jitter)
export const EARLY = 18;       // ms: the timer wakes this long before the frame is due, to watch the ticks

/** Draw on this tick? ts: the tick's timestamp, at: when the next frame is due (same clock),
 *  period: the display's refresh interval. A tick less than half a refresh early is the nearest
 *  one (0.45: a tie goes to the later tick, so it cannot flip between the two). */
export function isDue(ts, at, period = 1000 / 60) { return ts >= at - Math.max(SLACK, period * 0.45); }

/** How long the timer may sleep before watching the ticks for a frame due at `at`. */
export function sleepFor(nowMs, at) { return Math.max(0, at - nowMs - EARLY); }

/** The display's refresh interval, from the gaps between back-to-back ticks: the median of the
 *  last few, so a dropped tick (a double gap) does not count, and a display that changes its
 *  rate is followed within a few frames. stale(): too few gaps, or none for 2 s (the loop then
 *  asks for one tick more after a frame, only to measure: where every tick is due, as at 100 Hz,
 *  it would otherwise never see two in a row). */
export function refreshPeriod() {
  const gaps = []; let value = 1000 / 60, lastAt = -1e9;
  return {
    get value() { return value; },
    stale(nowMs) { return gaps.length < 5 || nowMs - lastAt > 2000; },
    add(gap, nowMs = 0) {
      if (!(gap > 2 && gap < 70)) return;
      gaps.push(gap); if (gaps.length > 9) gaps.shift(); lastAt = nowMs;
      const s = [...gaps].sort((a, b) => a - b); value = s[s.length >> 1];
    },
  };
}
