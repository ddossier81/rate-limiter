import { fixedWindow } from './algorithms/fixed-window.js'
import { slidingWindow } from './algorithms/sliding-window.js'
import { tokenBucket } from './algorithms/token-bucket.js'
import { assertPositiveInteger, assertPositiveNumber, assertValidCost } from './errors.js'
import { MemoryStore } from './store.js'
import type { AlgorithmImpl, Config, RateLimiter, RateLimiterOptions } from './types.js'

const DEFAULT_MAX_KEYS = 10_000

/**
 * Creates a rate limiter that keeps its state in memory.
 *
 * @example
 * const limiter = createRateLimiter({ algorithm: 'token-bucket', limit: 100, windowMs: 60_000 })
 * const { allowed, retryAfterMs } = limiter.consume(userId)
 *
 * @throws TypeError if an option is missing, malformed or does not apply to the algorithm
 */
export function createRateLimiter (options: RateLimiterOptions): RateLimiter {
  const { algorithm, limit, windowMs, burst, now = Date.now, maxKeys = DEFAULT_MAX_KEYS } = options

  assertPositiveInteger('limit', limit)
  assertPositiveNumber('windowMs', windowMs)
  assertPositiveInteger('maxKeys', maxKeys)

  if (burst !== undefined) {
    if (algorithm !== 'token-bucket') {
      throw new TypeError(`burst only applies to the token-bucket algorithm, not ${String(algorithm)}`)
    }
    assertPositiveInteger('burst', burst)
  }

  const config: Config = { limit, windowMs, capacity: burst ?? limit }

  switch (algorithm) {
    case 'fixed-window':
      return build(fixedWindow, config, now, maxKeys)
    case 'sliding-window':
      return build(slidingWindow, config, now, maxKeys)
    case 'token-bucket':
      return build(tokenBucket, config, now, maxKeys)
    default:
      throw new TypeError(
        `algorithm must be 'fixed-window', 'sliding-window' or 'token-bucket', got ${String(algorithm)}`
      )
  }
}

/** Connects a pure algorithm to a store and a clock. */
function build<State> (
  algorithm: AlgorithmImpl<State>,
  config: Config,
  now: () => number,
  maxKeys: number
): RateLimiter {
  const store = new MemoryStore<State>(maxKeys)

  return {
    consume (key, cost = 1) {
      assertValidCost(cost, config.capacity)

      const time = now()
      const decision = algorithm.decide(store.get(key, time), time, cost, config)

      store.set(key, decision.state, decision.expiresAt, time)
      return decision.result
    },

    peek (key, cost = 1) {
      assertValidCost(cost, config.capacity)

      const time = now()
      return algorithm.decide(store.get(key, time), time, cost, config).result
    },

    reset (key) {
      store.delete(key)
    },

    get size () {
      return store.size
    }
  }
}
