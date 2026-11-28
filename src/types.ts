/** Names of the available rate-limiting algorithms. */
export type Algorithm = 'fixed-window' | 'sliding-window' | 'token-bucket'

/** Options for {@link createRateLimiter}. */
export interface RateLimiterOptions {
  /** Which algorithm decides. */
  algorithm: Algorithm
  /** Maximum cost admitted per window (for token bucket: tokens refilled per window). */
  limit: number
  /** Window length in milliseconds. */
  windowMs: number
  /**
   * Token bucket only: bucket capacity, i.e. the largest burst admitted at once.
   * Defaults to `limit`. Rejected with a TypeError for the other algorithms.
   */
  burst?: number
  /** Clock in epoch milliseconds. Defaults to `Date.now`. Inject a fake in tests. */
  now?: () => number
  /**
   * Upper bound on tracked keys. Defaults to 10,000. When it is exceeded the
   * least recently written key is forgotten and starts over with a full quota,
   * so size this above the number of callers that are active at the same time.
   */
  maxKeys?: number
}

/** The outcome of one rate-limit decision. */
export interface RateLimitResult {
  /** Whether the request may proceed. When false, nothing was consumed. */
  allowed: boolean
  /** The configured limit (bucket capacity for token bucket). */
  limit: number
  /** Whole units still available immediately after this decision. Never negative. */
  remaining: number
  /**
   * Epoch milliseconds at which the quota is restored: the end of the current
   * window, or for token bucket the moment the bucket is full again.
   */
  resetAt: number
  /** 0 when allowed; otherwise milliseconds to wait before the same request can succeed. */
  retryAfterMs: number
}

/** A rate limiter that keeps its state in this process. */
export interface RateLimiter {
  /**
   * Decides for `key` and, if allowed, consumes `cost` units (default 1).
   *
   * @throws RangeError if `cost` is not a positive finite number or can never be admitted
   */
  consume(key: string, cost?: number): RateLimitResult
  /** Reports what `consume(key, cost)` would return right now, without consuming. */
  peek(key: string, cost?: number): RateLimitResult
  /** Forgets all state for `key`; its next request sees a full quota. */
  reset(key: string): void
  /**
   * Number of keys currently tracked. Entries that have expired but have not
   * been swept yet are included.
   */
  readonly size: number
}

/**
 * The part of a limiter the middleware needs. It may answer asynchronously,
 * which leaves room for limiters backed by a remote store.
 */
export interface AsyncRateLimiter {
  consume(key: string, cost?: number): RateLimitResult | Promise<RateLimitResult>
}

/** Validated settings shared by all algorithms. */
export interface Config {
  readonly limit: number
  readonly windowMs: number
  /** Largest cost a single request may have: `limit`, or `burst` for token bucket. */
  readonly capacity: number
}

/** What an algorithm returns for one request. */
export interface Decision<State> {
  result: RateLimitResult
  /** State to store. For a denied request the counters are unchanged. */
  state: State
  /** Epoch milliseconds after which the state is equivalent to no state at all. */
  expiresAt: number
}

/**
 * A rate-limiting algorithm as a pure function: it never reads the clock,
 * never touches a store and never mutates the state it is given.
 */
export interface AlgorithmImpl<State> {
  decide(state: State | undefined, now: number, cost: number, config: Config): Decision<State>
}
