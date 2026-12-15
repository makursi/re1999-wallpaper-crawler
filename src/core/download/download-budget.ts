// ── The download's budget: one attempt's time as a pure function ──
//
// The budget is a pure function of the length the response declares, so its
// corners are tested without waiting and only the abort itself needs the clock.
// The numbers are constants, not configuration: they describe the program's own
// download policy, not the owner's setup, and a knob would move the decision
// into every environment file and out of the Run's config snapshot.
//
// One attempt has one budget. The header phase, which has no declared length to
// derive one from yet, is bounded by the floor; once the response arrives the
// body timer receives what remains of `downloadBudgetMs(declaredLength)` counted
// from the attempt's start. The header wait is therefore spent from the same
// budget, not added to it.

/**
 * The slowest rate a Wallpaper download is expected to make progress at, in
 * bytes per second. The budget is the time that rate needs for the declared
 * length, so a slow but legitimate download of a large Wallpaper completes while
 * a stalled one fails: 25 KB/s is a phone-class link on a bad night.
 */
export const MIN_DOWNLOAD_RATE_BYTES_PER_SEC = 25 * 1024

/**
 * The shortest budget, for a small file: a minute covers connection setup, TLS
 * and a slow first byte, so a slow start is not mistaken for a stalled download.
 * It is also the header phase's bound, because no length is known while waiting.
 */
export const MIN_DOWNLOAD_BUDGET_MS = 60_000

/**
 * The longest budget a declared length may ask for. Ten minutes caps what one
 * slow-dripping attempt can cost, without refusing a legitimate 8 MB Wallpaper —
 * the floor rate needs about 5.5 minutes for that.
 */
export const MAX_DOWNLOAD_BUDGET_MS = 600_000

/**
 * The budget when the response declares no length (a chunked response): there is
 * no size to derive one from, so a flat five minutes stands in. It is a cap, not
 * the rule; the size-derived budget is why a large file may take longer.
 */
export const NO_LENGTH_DOWNLOAD_BUDGET_MS = 300_000

/**
 * How long one attempt may take in total, from the length its response declares:
 * `clamp(declaredLength / MIN_RATE, FLOOR, CEILING)`, and the flat cap when the
 * response declares no length. A 2 MB Wallpaper gets about 80 s and an 8 MB one
 * about 5.5 min. The header wait is counted against this budget, not added to it.
 */
export function downloadBudgetMs(declaredLength: number | null): number {
  if (declaredLength === null) return NO_LENGTH_DOWNLOAD_BUDGET_MS
  const neededMs = (declaredLength / MIN_DOWNLOAD_RATE_BYTES_PER_SEC) * 1000
  return Math.min(MAX_DOWNLOAD_BUDGET_MS, Math.max(MIN_DOWNLOAD_BUDGET_MS, Math.round(neededMs)))
}
