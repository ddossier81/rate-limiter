// Deliberately naive rate limiters used as test oracles. They keep the full
// history of admitted requests and recompute everything from it on each call,
// which is slow but easy to verify by reading. They share no code with src/.

interface Admitted {
  time: number
  cost: number
}

export interface ReferenceLimiter {
  consume: (key: string, time: number, cost: number) => boolean
}

/** Fixed window: sums the admitted cost whose timestamp falls in the current window. */
export function referenceFixedWindow (limit: number, windowMs: number): ReferenceLimiter {
  const history = new Map<string, Admitted[]>()

  return {
    consume (key, time, cost) {
      const admitted = history.get(key) ?? []
      history.set(key, admitted)

      const windowIndex = Math.floor(time / windowMs)
      const used = admitted
        .filter(entry => Math.floor(entry.time / windowMs) === windowIndex)
        .reduce((sum, entry) => sum + entry.cost, 0)

      if (used + cost > limit) {
        return false
      }
      admitted.push({ time, cost })
      return true
    }
  }
}

/**
 * Token bucket: replays every admitted request from the first one to find the
 * current token count. Tokens are tracked as integers scaled by `windowMs`
 * (one token = `windowMs` units, refill = `limit` units per millisecond), so
 * the arithmetic is exact for integer times and costs.
 */
export function referenceTokenBucket (limit: number, windowMs: number, capacity: number): ReferenceLimiter {
  const history = new Map<string, Admitted[]>()
  const full = capacity * windowMs

  return {
    consume (key, time, cost) {
      const admitted = history.get(key) ?? []
      history.set(key, admitted)

      let units = full
      let clock = admitted[0]?.time ?? time

      for (const entry of admitted) {
        units = Math.min(full, units + (entry.time - clock) * limit) - entry.cost * windowMs
        clock = entry.time
      }
      units = Math.min(full, units + (time - clock) * limit)

      if (units < cost * windowMs) {
        return false
      }
      admitted.push({ time, cost })
      return true
    }
  }
}
