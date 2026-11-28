import type { AlgorithmImpl } from '../types.js'

export interface FixedWindowState {
  /** Start of the window the count belongs to, in epoch milliseconds. */
  windowStart: number
  count: number
}

/**
 * Fixed window: counts requests in consecutive windows aligned to the epoch.
 *
 * Cheap and easy to reason about, but a caller can spend the whole limit at
 * the end of one window and again at the start of the next, so up to twice
 * the limit can pass within one window length.
 */
export const fixedWindow: AlgorithmImpl<FixedWindowState> = {
  decide (state, now, cost, { limit, windowMs }) {
    const windowStart = Math.floor(now / windowMs) * windowMs
    let count = state?.windowStart === windowStart ? state.count : 0

    const allowed = count + cost <= limit
    if (allowed) {
      count += cost
    }

    const resetAt = windowStart + windowMs

    return {
      result: {
        allowed,
        limit,
        remaining: Math.max(0, Math.floor(limit - count)),
        resetAt,
        retryAfterMs: allowed ? 0 : resetAt - now
      },
      state: { windowStart, count },
      expiresAt: resetAt
    }
  }
}
