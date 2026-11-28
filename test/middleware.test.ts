import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createRateLimiter,
  rateLimit,
  type RateLimitMiddlewareOptions,
  type RateLimitResult,
  type ResponseLike
} from '../src/index.js'
import { createClock } from './helpers/fake-clock.js'

const servers: Server[] = []

afterEach(async () => {
  await Promise.all(servers.splice(0).map(server => new Promise(resolve => server.close(resolve))))
})

/** Starts a real HTTP server with the middleware in front of a trivial handler. */
async function serve (options: RateLimitMiddlewareOptions<IncomingMessage>): Promise<string> {
  const middleware = rateLimit(options)
  const server = createServer((req, res) => {
    void middleware(req, res, (error) => {
      res.statusCode = error === undefined ? 200 : 500
      res.end(error === undefined ? 'ok' : 'error')
    })
  })

  servers.push(server)
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

/** A limiter of 2 requests per 10 seconds on a clock the test controls. */
function setup () {
  const clock = createClock(1_000_000)
  const limiter = createRateLimiter({ algorithm: 'fixed-window', limit: 2, windowMs: 10_000, now: clock.now })
  return { clock, limiter }
}

function fakeResponse () {
  const headers = new Map<string, string | number>()
  const res: ResponseLike & { body?: string } = {
    statusCode: 200,
    setHeader: (name, value) => headers.set(name, value),
    end: (body) => { if (body !== undefined) res.body = body }
  }
  return { res, headers }
}

const denied: RateLimitResult = { allowed: false, limit: 1, remaining: 0, resetAt: 0, retryAfterMs: 1 }

describe('rateLimit middleware over HTTP', () => {
  it('lets requests through and describes the quota in headers', async () => {
    const { clock, limiter } = setup()
    const url = await serve({ limiter, now: clock.now })

    const first = await fetch(url)
    clock.advance(2500)
    const second = await fetch(url)

    expect(first.status).toBe(200)
    expect(await first.text()).toBe('ok')
    expect(first.headers.get('ratelimit-limit')).toBe('2')
    expect(first.headers.get('ratelimit-remaining')).toBe('1')
    expect(first.headers.get('ratelimit-reset')).toBe('10')
    expect(first.headers.get('retry-after')).toBeNull()

    expect(second.headers.get('ratelimit-remaining')).toBe('0')
    expect(second.headers.get('ratelimit-reset')).toBe('8')
  })

  it('answers 429 with Retry-After once the limit is reached', async () => {
    const { clock, limiter } = setup()
    const url = await serve({ limiter, now: clock.now })
    await fetch(url)
    await fetch(url)
    clock.advance(4200)

    const response = await fetch(url)

    expect(response.status).toBe(429)
    expect(response.headers.get('content-type')).toBe('application/json')
    expect(response.headers.get('retry-after')).toBe('6')
    expect(response.headers.get('ratelimit-remaining')).toBe('0')
    expect(await response.json()).toEqual({ error: 'Too Many Requests', retryAfterMs: 5800 })
  })

  it('bypasses the limiter for skipped requests', async () => {
    const { limiter } = setup()
    const url = await serve({ limiter, skip: req => req.url === '/health' })

    const statuses = []
    for (let i = 0; i < 4; i++) statuses.push((await fetch(`${url}/health`)).status)
    const skipped = await fetch(`${url}/health`)

    expect(statuses).toEqual([200, 200, 200, 200])
    expect(skipped.headers.get('ratelimit-limit')).toBeNull()
    expect(limiter.size).toBe(0)
  })

  it('limits per key when a key generator is given', async () => {
    const { limiter } = setup()
    const url = await serve({ limiter, keyGenerator: req => String(req.headers['x-api-key']) })
    const call = (key: string) => fetch(url, { headers: { 'x-api-key': key } })

    await call('alice')
    await call('alice')

    expect((await call('alice')).status).toBe(429)
    expect((await call('bob')).status).toBe(200)
  })

  it('charges the cost returned by the cost function', async () => {
    const { limiter } = setup()
    const url = await serve({ limiter, cost: req => (req.method === 'POST' ? 2 : 1) })

    const post = await fetch(url, { method: 'POST' })
    const get = await fetch(url)

    expect(post.headers.get('ratelimit-remaining')).toBe('0')
    expect(get.status).toBe(429)
  })

  it('hands rejected requests to onLimited', async () => {
    const { limiter } = setup()
    const url = await serve({
      limiter,
      onLimited: (_req, res, result) => {
        res.statusCode = 503
        res.end(`slow down for ${result.retryAfterMs} ms`)
      }
    })
    await fetch(url)
    await fetch(url)

    const response = await fetch(url)

    expect(response.status).toBe(503)
    expect(response.headers.get('retry-after')).not.toBeNull()
    expect(await response.text()).toMatch(/^slow down for \d+ ms$/)
  })

  it('sets no RateLimit headers when they are turned off', async () => {
    const { limiter } = setup()
    const url = await serve({ limiter, headers: false })
    await fetch(url)
    await fetch(url)

    const response = await fetch(url)

    expect(response.status).toBe(429)
    expect(response.headers.get('ratelimit-limit')).toBeNull()
    expect(response.headers.get('ratelimit-remaining')).toBeNull()
    expect(response.headers.get('ratelimit-reset')).toBeNull()
    expect(response.headers.get('retry-after')).not.toBeNull()
  })

  it('identifies callers by their socket address by default', async () => {
    const consume = vi.fn(() => ({ ...denied, allowed: true }))
    const url = await serve({ limiter: { consume } })

    await fetch(url)

    expect(consume).toHaveBeenCalledWith('127.0.0.1', 1)
  })

  it('turns a failing limiter into an error response instead of failing open', async () => {
    const url = await serve({ limiter: { consume: () => { throw new Error('store unavailable') } } })

    expect((await fetch(url)).status).toBe(500)
  })
})

describe('rateLimit middleware called directly', () => {
  it('awaits limiters that answer with a promise', async () => {
    const { res, headers } = fakeResponse()
    const next = vi.fn()
    const middleware = rateLimit({
      limiter: { consume: () => Promise.resolve({ ...denied, allowed: true, limit: 7, remaining: 3 }) }
    })

    await middleware({}, res, next)

    expect(next).toHaveBeenCalledExactlyOnceWith()
    expect(headers.get('RateLimit-Limit')).toBe(7)
    expect(headers.get('RateLimit-Remaining')).toBe(3)
  })

  it('prefers req.ip and falls back to "unknown"', async () => {
    const consume = vi.fn(() => ({ ...denied, allowed: true }))
    const middleware = rateLimit({ limiter: { consume } })

    await middleware({ ip: '203.0.113.9', socket: { remoteAddress: '10.0.0.1' } }, fakeResponse().res, vi.fn())
    await middleware({}, fakeResponse().res, vi.fn())

    expect(consume).toHaveBeenNthCalledWith(1, '203.0.113.9', 1)
    expect(consume).toHaveBeenNthCalledWith(2, 'unknown', 1)
  })

  it('never reports a negative reset or a zero Retry-After', async () => {
    const { res, headers } = fakeResponse()
    const next = vi.fn()
    const middleware = rateLimit({ limiter: { consume: () => denied }, now: () => 5000 })

    await middleware({}, res, next)

    expect(next).not.toHaveBeenCalled()
    expect(res.statusCode).toBe(429)
    expect(headers.get('RateLimit-Reset')).toBe(0)
    expect(headers.get('Retry-After')).toBe(1)
    expect(JSON.parse(res.body ?? '')).toEqual({ error: 'Too Many Requests', retryAfterMs: 1 })
  })

  it.each([
    ['a limiter that throws', { limiter: { consume: () => { throw new Error('boom') } } }],
    ['a limiter that rejects', { limiter: { consume: () => Promise.reject(new Error('boom')) } }],
    ['a key generator that throws', {
      limiter: { consume: () => denied },
      keyGenerator: () => { throw new Error('boom') }
    }],
    ['an onLimited callback that throws', {
      limiter: { consume: () => denied },
      onLimited: () => { throw new Error('boom') }
    }]
  ] satisfies Array<[string, RateLimitMiddlewareOptions]>)('passes the error from %s to next', async (_name, options) => {
    const { res } = fakeResponse()
    const next = vi.fn()

    await rateLimit(options)({}, res, next)

    expect(next).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ message: 'boom' }))
  })
})
