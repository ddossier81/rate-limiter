import { describe, expect, it } from 'vitest'
import { createRateLimiter, type RateLimiterOptions } from '../src/index.js'
import { createClock } from './helpers/fake-clock.js'
import { mulberry32, randomInt } from './helpers/prng.js'
import { referenceFixedWindow, referenceTokenBucket, type ReferenceLimiter } from './helpers/reference.js'

const EVENTS = 10_000
const SEEDS = [1, 20_240_229, 987_654_321]

interface Scenario {
  name: string
  options: Omit<RateLimiterOptions, 'now'>
  reference: () => ReferenceLimiter
  /** Largest random gap between two events, in milliseconds. */
  maxGapMs: number
  maxCost: number
}

const scenarios: Scenario[] = [
  {
    name: 'fixed window, 10 per second',
    options: { algorithm: 'fixed-window', limit: 10, windowMs: 1000 },
    reference: () => referenceFixedWindow(10, 1000),
    maxGapMs: 20,
    maxCost: 3
  },
  {
    name: 'fixed window, 7 per 333 ms',
    options: { algorithm: 'fixed-window', limit: 7, windowMs: 333 },
    reference: () => referenceFixedWindow(7, 333),
    maxGapMs: 12,
    maxCost: 2
  },
  {
    name: 'token bucket, 10 per second',
    options: { algorithm: 'token-bucket', limit: 10, windowMs: 1000 },
    reference: () => referenceTokenBucket(10, 1000, 10),
    maxGapMs: 20,
    maxCost: 3
  },
  {
    name: 'token bucket, 3 per 700 ms with a burst of 12',
    options: { algorithm: 'token-bucket', limit: 3, windowMs: 700, burst: 12 },
    reference: () => referenceTokenBucket(3, 700, 12),
    maxGapMs: 60,
    maxCost: 4
  }
]

// Replays the same random traffic through the library and through a naive
// reference implementation and requires identical decisions for every event.
describe.each(scenarios)('oracle: $name', ({ options, reference, maxGapMs, maxCost }) => {
  it.each(SEEDS)('matches the reference for 10,000 random events (seed %i)', (seed) => {
    const random = mulberry32(seed)
    const clock = createClock(randomInt(random, 0, 100_000))
    const limiter = createRateLimiter({ ...options, now: clock.now })
    const oracle = reference()
    let admitted = 0

    for (let i = 0; i < EVENTS; i++) {
      clock.advance(randomInt(random, 0, maxGapMs))
      const key = `key-${randomInt(random, 0, 4)}`
      const cost = randomInt(random, 1, maxCost)

      const expected = oracle.consume(key, clock.now(), cost)
      const actual = limiter.consume(key, cost).allowed

      if (actual !== expected) {
        expect.fail(`event ${i} at ${clock.now()} ms: ${key} cost ${cost} expected allowed=${expected}`)
      }
      admitted += Number(actual)
    }

    // Guards against a scenario that only ever exercises one outcome.
    expect(admitted).toBeGreaterThan(EVENTS * 0.1)
    expect(admitted).toBeLessThan(EVENTS * 0.9)
  })
})
