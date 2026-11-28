import { describe, expect, it } from 'vitest'
import { createRateLimiter, type Algorithm } from '../src/index.js'
import { createClock } from './helpers/fake-clock.js'

const ALGORITHMS: Algorithm[] = ['fixed-window', 'sliding-window', 'token-bucket']

// Behaviour every algorithm must share. All requests here arrive at the same
// instant, where the three algorithms agree.
describe.each(ALGORITHMS)('%s: common behaviour', (algorithm) => {
  function setup () {
    const clock = createClock()
    const limiter = createRateLimiter({ algorithm, limit: 5, windowMs: 1000, now: clock.now })
    return { clock, limiter }
  }

  it('admits exactly the limit and rejects the next request', () => {
    const { limiter } = setup()

    const results = Array.from({ length: 6 }, () => limiter.consume('a').allowed)

    expect(results).toEqual([true, true, true, true, true, false])
  })

  it('counts remaining down to zero and never below', () => {
    const { limiter } = setup()

    const remaining = Array.from({ length: 7 }, () => limiter.consume('a').remaining)

    expect(remaining).toEqual([4, 3, 2, 1, 0, 0, 0])
  })

  it('reports the limit and no wait time on allowed requests', () => {
    const { limiter } = setup()

    expect(limiter.consume('a')).toMatchObject({ allowed: true, limit: 5, retryAfterMs: 0 })
  })

  it('consumes nothing when a request is rejected', () => {
    const { limiter } = setup()

    expect(limiter.consume('a', 4).allowed).toBe(true)
    expect(limiter.consume('a', 2).allowed).toBe(false)
    expect(limiter.consume('a', 1).allowed).toBe(true)
  })

  it('accepts fractional and multi-unit costs', () => {
    const { limiter } = setup()

    expect(limiter.consume('a', 2.5)).toMatchObject({ allowed: true, remaining: 2 })
    expect(limiter.consume('a', 2.5)).toMatchObject({ allowed: true, remaining: 0 })
    expect(limiter.consume('a', 0.5).allowed).toBe(false)
  })

  it('tracks keys independently', () => {
    const { limiter } = setup()

    for (let i = 0; i < 5; i++) limiter.consume('a')

    expect(limiter.consume('a').allowed).toBe(false)
    expect(limiter.consume('b')).toMatchObject({ allowed: true, remaining: 4 })
    expect(limiter.consume('')).toMatchObject({ allowed: true, remaining: 4 })
  })

  it('peeks without consuming or creating state', () => {
    const { limiter } = setup()

    expect(limiter.peek('a')).toMatchObject({ allowed: true, remaining: 4 })
    expect(limiter.peek('a', 5)).toMatchObject({ allowed: true, remaining: 0 })
    expect(limiter.size).toBe(0)
    expect(limiter.consume('a')).toMatchObject({ allowed: true, remaining: 4 })
  })

  it('peeks a rejection without changing the next decision', () => {
    const { limiter } = setup()
    limiter.consume('a', 5)

    expect(limiter.peek('a')).toEqual(limiter.consume('a'))
    expect(limiter.peek('a').allowed).toBe(false)
  })

  it('restores the full quota on reset', () => {
    const { limiter } = setup()
    limiter.consume('a', 5)

    limiter.reset('a')

    expect(limiter.size).toBe(0)
    expect(limiter.consume('a')).toMatchObject({ allowed: true, remaining: 4 })
  })

  it('forgets a key once its state has expired', () => {
    const { clock, limiter } = setup()
    limiter.consume('a', 5)

    clock.advance(10_000)

    expect(limiter.consume('a')).toMatchObject({ allowed: true, remaining: 4 })
  })

  it('evicts the least recently used key when maxKeys is exceeded', () => {
    const clock = createClock()
    const limiter = createRateLimiter({ algorithm, limit: 1, windowMs: 1000, now: clock.now, maxKeys: 2 })

    limiter.consume('a')
    limiter.consume('b')
    limiter.consume('c')

    expect(limiter.size).toBe(2)
    // 'a' was evicted and starts over; 'c' is still tracked.
    expect(limiter.consume('c').allowed).toBe(false)
    expect(limiter.consume('a').allowed).toBe(true)
  })
})
