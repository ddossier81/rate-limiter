import type { AlgorithmImpl } from '../types.js'

export interface TokenBucketState {
  tokens: number
  /** When `tokens` was last brought up to date, in epoch milliseconds. */
  updatedAt: number
}

/** Absorbs floating-point noise when the refill lands exactly on the cost. */
const EPSILON = 1e-9

/**
 * Token bucket: a bucket holding up to `capacity` tokens refills continuously
 * at `limit / windowMs` tokens per millisecond, and each request takes `cost`
 * tokens.
 *
 * Unlike the window algorithms it allows a burst of up to `capacity` at once
 * while still enforcing the average rate, and it has no window boundaries.
 */
export const tokenBucket: AlgorithmImpl<TokenBucketState> = {
  decide (state, now, cost, { limit, windowMs, capacity }) {
    const refillPerMs = limit / windowMs
    let tokens = capacity

    if (state !== undefined) {
      // A clock that jumps backwards must not remove or mint tokens.
      const elapsed = Math.max(0, now - state.updatedAt)
      tokens = Math.min(capacity, state.tokens + elapsed * refillPerMs)
    }

    const allowed = tokens >= cost - EPSILON
    if (allowed) {
      tokens = Math.max(0, tokens - cost)
    }

    const resetAt = now + Math.ceil((capacity - tokens) / refillPerMs)

    return {
      result: {
        allowed,
        limit: capacity,
        remaining: Math.floor(tokens + EPSILON),
        resetAt,
        retryAfterMs: allowed ? 0 : Math.ceil((cost - tokens) / refillPerMs)
      },
      // Stored even when denied, so the refill computed above is not lost.
      state: { tokens, updatedAt: now },
      // A full bucket is indistinguishable from an unknown key.
      expiresAt: resetAt
    }
  }
}
