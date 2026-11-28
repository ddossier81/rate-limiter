import { describe, expect, it } from 'vitest'
import { slidingWindow } from '../src/algorithms/sliding-window.js'
import { createRateLimiter } from '../src/index.js'
import { createClock } from './helpers/fake-clock.js'
import { mulberry32, randomInt } from './helpers/prng.js'

const config = { limit: 5, windowMs: 1000, capacity: 5 }

function setup (start = 0) {
  const clock = createClock(start)
  const limiter = createRateLimiter({ algorithm: 'sliding-window', limit: 5, windowMs: 1000, now: clock.now })
  return { clock, limiter }
}

describe('sliding window: decide', () => {
  it('starts empty for an unknown key', () => {
    const decision = slidingWindow.decide(undefined, 2345, 1, config)

    expect(decision.state).toEqual({ windowStart: 2000, count: 1, previousCount: 0 })
    expect(decision.result).toEqual({ allowed: true, limit: 5, remaining: 4, resetAt: 3000, retryAfterMs: 0 })
    expect(decision.expiresAt).toBe(4000)
  })

  it('does not mutate the state it is given', () => {
    const state = Object.freeze({ windowStart: 2000, count: 2, previousCount: 1 })

    slidingWindow.decide(state, 2100, 1, config)

    expect(state).toEqual({ windowStart: 2000, count: 2, previousCount: 1 })
  })

  it('turns the stored window into the previous one when time moves on', () => {
    const decision = slidingWindow.decide({ windowStart: 1000, count: 4, previousCount: 3 }, 2900, 1, config)

    expect(decision.state).toEqual({ windowStart: 2000, count: 1, previousCount: 4 })
  })

  it('ignores state that is two or more windows old', () => {
    const decision = slidingWindow.decide({ windowStart: 0, count: 5, previousCount: 5 }, 2000, 5, config)

    expect(decision.result.allowed).toBe(true)
    expect(decision.state).toEqual({ windowStart: 2000, count: 5, previousCount: 0 })
  })
})

describe('sliding window: limiter', () => {
  it('does not admit a second burst right after a window boundary', () => {
    const { clock, limiter } = setup(999)
    let admitted = 0

    for (let i = 0; i < 5; i++) admitted += Number(limiter.consume('a').allowed)
    clock.set(1000)
    for (let i = 0; i < 5; i++) admitted += Number(limiter.consume('a').allowed)

    expect(admitted).toBe(5)
  })

  it('lets the previous window fade out linearly', () => {
    const { clock, limiter } = setup()
    limiter.consume('a', 5)

    // Half-way through the next window, half of the previous 5 still counts.
    clock.set(1500)

    expect(limiter.peek('a', 2.5).allowed).toBe(true)
    expect(limiter.consume('a')).toMatchObject({ allowed: true, remaining: 1 })
    expect(limiter.consume('a')).toMatchObject({ allowed: true, remaining: 0 })
    expect(limiter.consume('a').allowed).toBe(false)
  })

  it('tells exactly how long to wait for the previous window to fade', () => {
    const { clock, limiter } = setup()
    limiter.consume('a', 5)
    clock.set(1000)

    const { allowed, retryAfterMs } = limiter.consume('a')
    expect(allowed).toBe(false)
    // One unit fits once a fifth of the previous window has faded.
    expect(retryAfterMs).toBe(200)

    clock.advance(retryAfterMs - 1)
    expect(limiter.consume('a').allowed).toBe(false)

    clock.advance(1)
    expect(limiter.consume('a').allowed).toBe(true)
  })

  it('reports the rest of the window when the current window alone is full', () => {
    const { clock, limiter } = setup(300)
    limiter.consume('a', 5)

    expect(limiter.consume('a')).toMatchObject({ allowed: false, resetAt: 1000, retryAfterMs: 700 })

    // Waiting that long is necessary but not sufficient: the full window then
    // counts as the previous one.
    clock.advance(700)
    expect(limiter.consume('a').allowed).toBe(false)
  })

  it('waits at least one millisecond when rounding would give zero', () => {
    const decision = slidingWindow.decide(
      { windowStart: 1000, count: 0, previousCount: 5 }, 1199.9999, 1, config
    )

    expect(decision.result).toMatchObject({ allowed: false, retryAfterMs: 1 })
  })

  it('starts fresh after two idle windows', () => {
    const { clock, limiter } = setup()
    limiter.consume('a', 5)

    clock.set(2000)

    expect(limiter.consume('a', 5).allowed).toBe(true)
  })

  it.each([11, 22, 33])('never admits more than the limit inside one aligned window (seed %i)', (seed) => {
    const random = mulberry32(seed)
    const clock = createClock(randomInt(random, 0, 5000))
    const limit = 20
    const windowMs = 1000
    const limiter = createRateLimiter({ algorithm: 'sliding-window', limit, windowMs, now: clock.now })
    const admittedPerWindow = new Map<string, number>()

    for (let i = 0; i < 10_000; i++) {
      clock.advance(randomInt(random, 0, 60))
      const key = `key-${randomInt(random, 0, 3)}`
      const cost = randomInt(random, 1, 3)

      if (limiter.consume(key, cost).allowed) {
        const bucket = `${key}@${Math.floor(clock.now() / windowMs)}`
        admittedPerWindow.set(bucket, (admittedPerWindow.get(bucket) ?? 0) + cost)
      }
    }

    expect(admittedPerWindow.size).toBeGreaterThan(100)
    expect(Math.max(...admittedPerWindow.values())).toBeLessThanOrEqual(limit)
  })
})
