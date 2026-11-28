import { describe, expect, it } from 'vitest'
import { tokenBucket } from '../src/algorithms/token-bucket.js'
import { createRateLimiter } from '../src/index.js'
import { createClock } from './helpers/fake-clock.js'

const config = { limit: 5, windowMs: 1000, capacity: 5 }

function setup (options: { burst?: number, start?: number } = {}) {
  const clock = createClock(options.start ?? 0)
  const limiter = createRateLimiter({
    algorithm: 'token-bucket',
    limit: 5,
    windowMs: 1000,
    now: clock.now,
    ...(options.burst !== undefined && { burst: options.burst })
  })
  return { clock, limiter }
}

describe('token bucket: decide', () => {
  it('starts with a full bucket for an unknown key', () => {
    const decision = tokenBucket.decide(undefined, 2345, 1, config)

    expect(decision.state).toEqual({ tokens: 4, updatedAt: 2345 })
    // One token is missing and refills in 200 ms.
    expect(decision.result).toEqual({ allowed: true, limit: 5, remaining: 4, resetAt: 2545, retryAfterMs: 0 })
    expect(decision.expiresAt).toBe(2545)
  })

  it('does not mutate the state it is given', () => {
    const state = Object.freeze({ tokens: 2, updatedAt: 1000 })

    tokenBucket.decide(state, 1100, 1, config)

    expect(state).toEqual({ tokens: 2, updatedAt: 1000 })
  })

  it('keeps the refill it computed when it rejects', () => {
    const decision = tokenBucket.decide({ tokens: 0, updatedAt: 1000 }, 1100, 1, config)

    expect(decision.result).toMatchObject({ allowed: false, remaining: 0, retryAfterMs: 100 })
    expect(decision.state).toEqual({ tokens: 0.5, updatedAt: 1100 })
  })
})

describe('token bucket: limiter', () => {
  it('admits a whole burst at once and reports the capacity as the limit', () => {
    const { limiter } = setup({ burst: 10 })

    const results = Array.from({ length: 11 }, () => limiter.consume('a'))

    expect(results.filter(result => result.allowed)).toHaveLength(10)
    expect(results[0]).toMatchObject({ limit: 10, remaining: 9 })
    expect(results[10]).toMatchObject({ allowed: false, remaining: 0 })
  })

  it('refills one token every windowMs / limit', () => {
    const { clock, limiter } = setup()
    limiter.consume('a', 5)

    clock.advance(199)
    expect(limiter.consume('a').allowed).toBe(false)

    clock.advance(1)
    expect(limiter.consume('a').allowed).toBe(true)
    expect(limiter.consume('a').allowed).toBe(false)
  })

  it('tells exactly how long to wait', () => {
    const { clock, limiter } = setup()
    limiter.consume('a', 5)
    clock.advance(50)

    const { retryAfterMs } = limiter.consume('a', 3)
    // 0.25 tokens are back; the missing 2.75 take 550 ms.
    expect(retryAfterMs).toBe(550)

    clock.advance(retryAfterMs - 1)
    expect(limiter.consume('a', 3).allowed).toBe(false)

    clock.advance(1)
    expect(limiter.consume('a', 3).allowed).toBe(true)
  })

  it('reports when the bucket is full again as resetAt', () => {
    const { limiter } = setup({ start: 10_000 })

    expect(limiter.consume('a', 2).resetAt).toBe(10_400)
    expect(limiter.consume('a', 3).resetAt).toBe(11_000)
  })

  it('never holds more than its capacity after a long idle period', () => {
    const { clock, limiter } = setup({ burst: 8 })
    limiter.consume('a', 8)

    clock.advance(1_000_000_000)

    const results = Array.from({ length: 9 }, () => limiter.consume('a').allowed)
    expect(results.filter(Boolean)).toHaveLength(8)
  })

  it('enforces the average rate over a long run', () => {
    const { clock, limiter } = setup()
    let admitted = 0

    // 10 seconds of one request per millisecond.
    for (let i = 0; i < 10_000; i++) {
      admitted += Number(limiter.consume('a').allowed)
      clock.advance(1)
    }

    // The initial burst of 5, plus one token every 200 ms up to t = 9,800.
    expect(admitted).toBe(54)
  })

  it('neither mints tokens nor fails when the clock moves backwards', () => {
    const { clock, limiter } = setup({ start: 1000 })
    limiter.consume('a', 3)

    clock.set(500)

    expect(limiter.consume('a')).toMatchObject({ allowed: true, remaining: 1 })
    expect(limiter.consume('a')).toMatchObject({ allowed: true, remaining: 0 })
    expect(limiter.consume('a').allowed).toBe(false)
  })
})
