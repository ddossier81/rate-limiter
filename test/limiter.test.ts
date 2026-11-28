import { describe, expect, it } from 'vitest'
import { createRateLimiter, type RateLimiterOptions } from '../src/index.js'

const valid: RateLimiterOptions = { algorithm: 'fixed-window', limit: 10, windowMs: 1000 }

/** Builds options that TypeScript would reject, as untyped callers can. */
function withOption (name: string, value: unknown): RateLimiterOptions {
  return { ...valid, [name]: value }
}

describe('createRateLimiter: option validation', () => {
  it.each([undefined, 'leaky-bucket', 42])('rejects algorithm %j', (algorithm) => {
    expect(() => createRateLimiter(withOption('algorithm', algorithm))).toThrow(TypeError)
    expect(() => createRateLimiter(withOption('algorithm', algorithm))).toThrow(/algorithm/)
  })

  it.each([0, -1, NaN, Infinity, 1.5, '10', undefined])('rejects limit %j', (limit) => {
    expect(() => createRateLimiter(withOption('limit', limit))).toThrow(TypeError)
    expect(() => createRateLimiter(withOption('limit', limit))).toThrow(/limit/)
  })

  it.each([0, -1000, NaN, Infinity, '1000', undefined])('rejects windowMs %j', (windowMs) => {
    expect(() => createRateLimiter(withOption('windowMs', windowMs))).toThrow(TypeError)
    expect(() => createRateLimiter(withOption('windowMs', windowMs))).toThrow(/windowMs/)
  })

  it.each([0, -5, 2.5, NaN, '100'])('rejects maxKeys %j', (maxKeys) => {
    expect(() => createRateLimiter(withOption('maxKeys', maxKeys))).toThrow(TypeError)
    expect(() => createRateLimiter(withOption('maxKeys', maxKeys))).toThrow(/maxKeys/)
  })

  it.each([0, -1, 2.5, Infinity])('rejects burst %j', (burst) => {
    const options: RateLimiterOptions = { ...valid, algorithm: 'token-bucket', burst }

    expect(() => createRateLimiter(options)).toThrow(TypeError)
    expect(() => createRateLimiter(options)).toThrow(/burst/)
  })

  it.each(['fixed-window', 'sliding-window'] as const)('rejects burst for %s', (algorithm) => {
    expect(() => createRateLimiter({ ...valid, algorithm, burst: 20 })).toThrow(TypeError)
    expect(() => createRateLimiter({ ...valid, algorithm, burst: 20 })).toThrow(/burst only applies/)
  })

  it('accepts a fractional window length', () => {
    expect(() => createRateLimiter({ ...valid, windowMs: 0.5 })).not.toThrow()
  })
})

describe('createRateLimiter: cost validation', () => {
  it.each([0, -1, NaN, Infinity])('rejects cost %j', (cost) => {
    const limiter = createRateLimiter(valid)

    expect(() => limiter.consume('a', cost)).toThrow(RangeError)
    expect(() => limiter.peek('a', cost)).toThrow(/cost/)
  })

  it('rejects a cost that could never be admitted', () => {
    const limiter = createRateLimiter(valid)

    expect(() => limiter.consume('a', 11)).toThrow(RangeError)
    expect(() => limiter.peek('a', 11)).toThrow(/never be admitted/)
    expect(limiter.consume('a', 10).allowed).toBe(true)
  })

  it('measures the maximum cost against the burst for token bucket', () => {
    const limiter = createRateLimiter({ algorithm: 'token-bucket', limit: 10, windowMs: 1000, burst: 3 })

    expect(() => limiter.consume('a', 4)).toThrow(RangeError)
    expect(limiter.consume('a', 3).allowed).toBe(true)
  })

  it('does not touch the store when the cost is invalid', () => {
    const limiter = createRateLimiter(valid)

    expect(() => limiter.consume('a', 0)).toThrow()
    expect(limiter.size).toBe(0)
  })
})

describe('createRateLimiter: defaults', () => {
  it.each(['fixed-window', 'sliding-window', 'token-bucket'] as const)(
    'works with the system clock for %s', (algorithm) => {
      const limiter = createRateLimiter({ algorithm, limit: 2, windowMs: 60_000 })
      const before = Date.now()

      const result = limiter.consume('a')

      expect(result.allowed).toBe(true)
      expect(result.resetAt).toBeGreaterThan(before)
      expect(limiter.size).toBe(1)
    }
  )
})
