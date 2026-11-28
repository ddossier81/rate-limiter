import type { AlgorithmImpl } from '../types.js'

export interface SlidingWindowState {
  /** Start of the current window, in epoch milliseconds. */
  windowStart: number
  /** Cost admitted in the current window. */
  count: number
  /** Cost admitted in the window before it. */
  previousCount: number
}

/** Absorbs floating-point noise when the estimate lands exactly on the limit. */
const EPSILON = 1e-9

/**
 * Sliding window counter: approximates a rolling window from two fixed-window
 * counters. The previous window's count is weighted by how much of it still
 * overlaps a window of the same length ending now.
 *
 * It assumes the previous window's requests were spread evenly, so it is an
 * estimate, but it removes the boundary burst of the fixed window at the cost
 * of one extra number per key.
 */
export const slidingWindow: AlgorithmImpl<SlidingWindowState> = {
  decide (state, now, cost, { limit, windowMs }) {
    const windowStart = Math.floor(now / windowMs) * windowMs
    let count = 0
    let previousCount = 0

    if (state?.windowStart === windowStart) {
      count = state.count
      previousCount = state.previousCount
    } else if (state?.windowStart === windowStart - windowMs) {
      // The stored window has just become the previous one.
      previousCount = state.count
    }

    const elapsed = (now - windowStart) / windowMs
    const carriedOver = previousCount * (1 - elapsed)

    const allowed = carriedOver + count + cost <= limit + EPSILON
    if (allowed) {
      count += cost
    }

    const resetAt = windowStart + windowMs

    return {
      result: {
        allowed,
        limit,
        remaining: Math.max(0, Math.floor(limit - carriedOver - count + EPSILON)),
        resetAt,
        retryAfterMs: allowed
          ? 0
          : retryAfter(now, windowStart, cost, count, previousCount, limit, windowMs)
      },
      state: { windowStart, count, previousCount },
      // The counters still matter as "previous" during the next window.
      expiresAt: windowStart + 2 * windowMs
    }
  }
}

/**
 * Time until a denied request fits. If only the fading weight of the previous
 * window is in the way, this is exact. If the current window alone is too
 * full, the request cannot fit before the window ends and the result is a
 * lower bound.
 */
function retryAfter (
  now: number,
  windowStart: number,
  cost: number,
  count: number,
  previousCount: number,
  limit: number,
  windowMs: number
): number {
  const room = limit - count - cost

  if (room < 0 || previousCount === 0) {
    return windowStart + windowMs - now
  }

  // Solve previousCount * (1 - elapsed) <= room for the elapsed fraction.
  const elapsedNeeded = 1 - room / previousCount
  return Math.max(1, Math.ceil(windowStart + elapsedNeeded * windowMs - now))
}
