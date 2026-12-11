// Frame pacing for the pet page. A frame is drawn on a display refresh tick (the timestamp
// requestAnimationFrame passes): the first tick at or after the time it is due, less a little for
// timestamp jitter. Every frame then lasts the same whole number of refreshes, whatever the
// display's rate (60, 144, 180 Hz…). Before, a timer ran for the frame interval less 4 ms and the
// frame waited for the next tick after it: at 30 fps the gaps went from 30 to 45 ms, which shows
// on anything that moves steadily (a bird going by, the ball).

export const SLACK = 2;        // ms: ticks this much early still count
export const EARLY = 18;       // ms: the timer wakes this long before the frame is due, to watch the ticks

/** Draw on this tick? ts: the tick's timestamp, at: when the next frame is due (same clock). */
export function isDue(ts, at) { return ts >= at - SLACK; }

/** How long the timer may sleep before watching the ticks for a frame due at `at`. */
export function sleepFor(nowMs, at) { return Math.max(0, at - nowMs - EARLY); }
