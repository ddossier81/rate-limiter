import type { AsyncRateLimiter, RateLimitResult } from './types.js'

/** The parts of an incoming request the middleware reads. Express requests match it. */
export interface RequestLike {
  ip?: string | undefined
  socket?: { remoteAddress?: string | undefined } | undefined
}

/** The parts of a response the middleware uses. Node and Express responses match it. */
export interface ResponseLike {
  statusCode: number
  setHeader(name: string, value: string | number): unknown
  end(body?: string): unknown
}

/** Continues to the next handler, or to the error handler when given an error. */
export type Next = (error?: unknown) => void

/** A handler with the Express/Connect signature. */
export type Middleware<Req extends RequestLike = RequestLike> =
  (req: Req, res: ResponseLike, next: Next) => Promise<void>

/** Options for {@link rateLimit}. */
export interface RateLimitMiddlewareOptions<Req extends RequestLike = RequestLike> {
  /** Limiter to consult. It may answer synchronously or with a promise. */
  limiter: AsyncRateLimiter
  /**
   * Identifies the caller. Defaults to the client address:
   * `req.ip ?? req.socket?.remoteAddress ?? 'unknown'`.
   */
  keyGenerator?: (req: Req) => string
  /** Cost of this request. Defaults to 1. */
  cost?: (req: Req) => number
  /** Return true to let a request through without consulting the limiter. */
  skip?: (req: Req) => boolean
  /** Whether to set the `RateLimit-*` headers. Defaults to true. */
  headers?: boolean
  /** Replaces the default 429 response. `Retry-After` is already set when it runs. */
  onLimited?: (req: Req, res: ResponseLike, result: RateLimitResult) => void
  /**
   * Clock used to turn `resetAt` into the `RateLimit-Reset` header. Defaults to
   * `Date.now`; pass the limiter's clock if that one is not the system clock.
   */
  now?: () => number
}

/**
 * Creates middleware that rejects requests over the limit with `429 Too Many
 * Requests`.
 *
 * Every response carries `RateLimit-Limit`, `RateLimit-Remaining` and
 * `RateLimit-Reset` (seconds), following the IETF draft "RateLimit header
 * fields for HTTP" (draft-ietf-httpapi-ratelimit-headers-06). Rejected
 * requests also carry `Retry-After`.
 *
 * If the limiter or a callback fails, the error is passed to `next`, so a
 * broken limiter surfaces as a server error instead of silently letting
 * every request through.
 */
export function rateLimit<Req extends RequestLike = RequestLike> (
  options: RateLimitMiddlewareOptions<Req>
): Middleware<Req> {
  const {
    limiter,
    keyGenerator = clientAddress,
    cost,
    skip,
    headers = true,
    onLimited,
    now = Date.now
  } = options

  return async function rateLimitMiddleware (req, res, next) {
    let result: RateLimitResult

    try {
      if (skip?.(req) === true) {
        next()
        return
      }

      result = await limiter.consume(keyGenerator(req), cost?.(req) ?? 1)

      if (headers) {
        res.setHeader('RateLimit-Limit', result.limit)
        res.setHeader('RateLimit-Remaining', result.remaining)
        res.setHeader('RateLimit-Reset', Math.max(0, Math.ceil((result.resetAt - now()) / 1000)))
      }

      if (!result.allowed) {
        res.setHeader('Retry-After', Math.max(1, Math.ceil(result.retryAfterMs / 1000)))

        if (onLimited !== undefined) {
          onLimited(req, res, result)
        } else {
          res.statusCode = 429
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ error: 'Too Many Requests', retryAfterMs: result.retryAfterMs }))
        }
        return
      }
    } catch (error) {
      next(error)
      return
    }

    next()
  }
}

function clientAddress (req: RequestLike): string {
  return req.ip ?? req.socket?.remoteAddress ?? 'unknown'
}
