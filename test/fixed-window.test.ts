import { describe, expect, it } from 'vitest'
import { fixedWindow } from '../src/algorithms/fixed-window.js'
import { createRateLimiter } from '../src/index.js'
import { createClock } from './helpers/fake-clock.js'

const config = { limit: 5, windowMs: 1000, capacity: 5 }

function setup (start = 0) {
  const clock = createClock(start)
  const limiter = createRateLimiter({ algorithm: 'fixed-window', limit: 5, windowMs: 1000, now: clock.now })
  return { clock, limiter }
}

describe('fixed window: decide', () => {
  it('starts a window aligned to the epoch for an unknown key', () => {
    const decision = fixedWindow.decide(undefined, 2345, 1, config)

    expect(decision.state).toEqual({ windowStart: 2000, count: 1 })
    expect(decision.result).toEqual({ allowed: true, limit: 5, remaining: 4, resetAt: 3000, retryAfterMs: 0 })
    expect(decision.expiresAt).toBe(3000)
  })

  it('does not mutate the state it is given', () => {
    const state = Object.freeze({ windowStart: 2000, count: 2 })

    const decision = fixedWindow.decide(state, 2100, 1, config)

    expect(state).toEqual({ windowStart: 2000, count: 2 })
    expect(decision.state).toEqual({ windowStart: 2000, count: 3 })
  })

  it('returns the unchanged count when it rejects', () => {
    const decision = fixedWindow.decide({ windowStart: 2000, count: 5 }, 2400, 1, config)

    expect(decision.state).toEqual({ windowStart: 2000, count: 5 })
    expect(decision.result).toEqual({ allowed: false, limit: 5, remaining: 0, resetAt: 3000, retryAfterMs: 600 })
  })

  it('ignores a count from an earlier window', () => {
    const decision = fixedWindow.decide({ windowStart: 1000, count: 5 }, 2000, 1, config)

    expect(decision.state).toEqual({ windowStart: 2000, count: 1 })
  })
})

describe('fixed window: limiter', () => {
  it('reports the end of the current window as resetAt', () => {
    const { limiter } = setup(1_700_000_000_123)

    expect(limiter.consume('a').resetAt).toBe(1_700_000_001_000)
  })

  it('tells exactly how long to wait', () => {
    const { clock, limiter } = setup(250)
    limiter.consume('a', 5)

    const { retryAfterMs } = limiter.consume('a')
    expect(retryAfterMs).toBe(750)

    clock.advance(retryAfterMs - 1)
    expect(limiter.consume('a').allowed).toBe(false)

    clock.advance(1)
    expect(limiter.consume('a').allowed).toBe(true)
  })

  it('resets the counter exactly at the window boundary', () => {
    const { clock, limiter } = setup(999)
    limiter.consume('a', 5)
    expect(limiter.consume('a').allowed).toBe(false)

    clock.set(1000)

    expect(limiter.consume('a')).toMatchObject({ allowed: true, remaining: 4 })
  })

  it('admits twice the limit across a window boundary', () => {
    const { clock, limiter } = setup(999)
    let admitted = 0

    for (let i = 0; i < 5; i++) admitted += Number(limiter.consume('a').allowed)
    clock.set(1000)
    for (let i = 0; i < 5; i++) admitted += Number(limiter.consume('a').allowed)

    // The known weakness of this algorithm: 10 requests within 2 ms.
    expect(admitted).toBe(10)
  })
})
