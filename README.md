# Rate Limiter

[![CI](https://github.com/ddossier81/rate-limiter/actions/workflows/ci.yml/badge.svg)](https://github.com/ddossier81/rate-limiter/actions/workflows/ci.yml)

> Three rate-limiting algorithms behind one interface, with measurements of how strictly each one
> actually enforces a limit.

A small TypeScript library that answers one question: *may this caller do this right now?* It
implements fixed window, sliding window counter and token bucket as pure functions, keeps state in
a memory-bounded store, and ships an Express-compatible middleware. It has zero runtime
dependencies and uses no timers.

## Quick start

```ts
import { createRateLimiter } from './src/index.js'

// 100 requests per minute per key
const limiter = createRateLimiter({ algorithm: 'sliding-window', limit: 100, windowMs: 60_000 })

const result = limiter.consume('user-42')

if (!result.allowed) {
  console.log(`Try again in ${result.retryAfterMs} ms`)
}
```

As HTTP middleware:

```ts
import express from 'express'
import { createRateLimiter, rateLimit } from './src/index.js'

const limiter = createRateLimiter({ algorithm: 'token-bucket', limit: 5, windowMs: 10_000 })
const app = express()

app.get('/', rateLimit({ limiter }), (req, res) => res.json({ ok: true }))
```

```text
$ for i in $(seq 8); do curl -s -o /dev/null -w "%{http_code} " localhost:3000; done
200 200 200 200 200 429 429 429

HTTP/1.1 429 Too Many Requests
RateLimit-Limit: 5
RateLimit-Remaining: 0
RateLimit-Reset: 10
Retry-After: 2
Content-Type: application/json

{"error":"Too Many Requests","retryAfterMs":1947}
```

## Algorithms

| | Fixed window | Sliding window counter | Token bucket |
| --- | --- | --- | --- |
| How it works | Counts requests in consecutive windows | Weights the previous window's count by its remaining overlap | A bucket refills continuously; each request takes tokens |
| State per key | 2 numbers | 3 numbers | 2 numbers |
| Bursts | Up to 2 × limit across a boundary | Smoothed | Up to the bucket capacity, by design |
| Accuracy | Exact per window, loose across windows | Approximate, close to a true rolling window | Exact average rate |
| Typical use | Simple quotas ("1,000 per day") | Public API limits | Smoothing traffic while tolerating short bursts |

### Fixed window

Time is cut into windows aligned to the clock, and each window has its own counter.

```text
limit 5        window 1          |        window 2
requests   . . . . . x x x x x  |  x x x x x . . . . .
                     └──── 10 admitted within a moment ────┘
```

It is the cheapest algorithm, but the counter resets all at once. A caller can spend the whole
limit at the end of one window and again at the start of the next.

### Sliding window counter

Keeps the current and the previous window's count and estimates a rolling window from them:

```text
estimate = previous × (share of the previous window still in view) + current

           previous window: 5         |  current window: 1
                       ├──── 40% ─────┤───── 60% elapsed ─────►  now
estimate = 5 × 0.4 + 1 = 3
```

This removes the boundary burst for one extra number per key. It assumes the previous window's
requests were evenly spread, so it is an estimate rather than an exact count.

### Token bucket

A bucket holds up to `burst` tokens and refills at `limit / windowMs`. A request is admitted if
enough tokens are there.

```text
capacity 5, refill 1 token per 200 ms

tokens  5 ─┐ burst of 5        ┌─ 1 ─┐     ┌─ 1 ─┐
           └─ 0 ───────────────┘     └─ 0 ─┘     └─ 0   …
time    0 ms                 200 ms      400 ms
```

There are no window boundaries. A caller who has been idle may burst; a caller who is always busy
is held to the average rate.

## Results

All numbers below are the unedited output of the scripts in this repository.

### How strictly is the limit enforced?

`npm run simulate` replays four traffic shapes against a limit of 100 requests per 10 seconds for
120 simulated seconds. "Worst window" is the most requests admitted inside any *rolling* 10-second
span, which is what a limit of "100 per 10 seconds" intuitively promises.

**steady**: one request every 50 ms (twice the allowed rate)

| Algorithm | Sent | Admitted | Worst window | Over the limit |
| --- | ---: | ---: | ---: | ---: |
| fixed-window | 2400 | 1200 | 100 | 0% |
| sliding-window | 2400 | 1189 | 100 | 0% |
| token-bucket | 2400 | 1299 | 199 | 99% |

**boundary burst**: 100 requests right before and 100 right after each window boundary

| Algorithm | Sent | Admitted | Worst window | Over the limit |
| --- | ---: | ---: | ---: | ---: |
| fixed-window | 2200 | 1200 | 200 | 100% |
| sliding-window | 2200 | 1091 | 100 | 0% |
| token-bucket | 2200 | 1101 | 101 | 1% |

**random**: Poisson arrivals averaging 15 requests per second

| Algorithm | Sent | Admitted | Worst window | Over the limit |
| --- | ---: | ---: | ---: | ---: |
| fixed-window | 1779 | 1200 | 126 | 26% |
| sliding-window | 1779 | 1179 | 108 | 8% |
| token-bucket | 1779 | 1297 | 167 | 67% |

**idle then burst**: 30 s of silence, then 300 requests within 1 s, repeated

| Algorithm | Sent | Admitted | Worst window | Over the limit |
| --- | ---: | ---: | ---: | ---: |
| fixed-window | 900 | 300 | 100 | 0% |
| sliding-window | 900 | 300 | 100 | 0% |
| token-bucket | 900 | 327 | 109 | 9% |

What the numbers show:

- **Fixed window lets through exactly twice the limit** when traffic straddles a boundary, and 26%
  too much under ordinary random traffic.
- **Sliding window stays within 8% of the limit in every pattern**, and is exact in three of four.
  The 8% under random traffic is the cost of its even-spread assumption.
- **Token bucket's overshoot is its intended behaviour, not an error.** With a capacity of 100 it
  admits a burst of 100 and then refills 100 more over the next 10 seconds, so 199 in the first
  rolling window is expected. Over the full run it admits the initial burst plus the configured
  rate (1,299 against 1,200). Set `burst` lower to tighten it.

### Throughput

`npm run benchmark` measures `consume()` over 1,000 keys with both allowed and rejected decisions.

```text
Node.js v24.21.0 on AMD Ryzen 7 7800X3D 8-Core Processor
2,000,000 decisions over 1,000 keys, median of 5 rounds
```

| Algorithm | Decisions per second | Time per decision |
| --- | ---: | ---: |
| fixed-window | 13,563,183 | 74 ns |
| sliding-window | 11,326,106 | 88 ns |
| token-bucket | 11,836,378 | 84 ns |

These figures depend on the machine. The useful conclusion is relative: the more accurate
algorithms cost roughly 15 to 20% more per decision than the simplest one, and all three are far below
the cost of handling an HTTP request.

### Tests

138 tests in 8 files, finishing in under a second because none of them waits on real time.

| Statements | Branches | Functions | Lines |
| ---: | ---: | ---: | ---: |
| 100% (131/131) | 100% (82/82) | 100% (23/23) | 100% (131/131) |

The build fails if coverage drops below 95% (90% for branches).

## API

### `createRateLimiter(options)`

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `algorithm` | `'fixed-window' \| 'sliding-window' \| 'token-bucket'` | required | Which algorithm decides |
| `limit` | positive integer | required | Cost admitted per window; for token bucket, tokens refilled per window |
| `windowMs` | positive number | required | Window length in milliseconds |
| `burst` | positive integer | `limit` | Token bucket only: bucket capacity |
| `now` | `() => number` | `Date.now` | Clock in epoch milliseconds |
| `maxKeys` | positive integer | `10000` | Upper bound on tracked keys |

Invalid options throw a `TypeError` that names the option.

The returned limiter has:

| Member | Description |
| --- | --- |
| `consume(key, cost = 1)` | Decides and, if allowed, consumes `cost` units |
| `peek(key, cost = 1)` | Returns what `consume` would return, without consuming or creating state |
| `reset(key)` | Forgets the key |
| `size` | Number of tracked keys |

`cost` may be fractional. A cost that is not a positive finite number, or that exceeds what could
ever be admitted, throws a `RangeError`.

Every decision is a `RateLimitResult`:

| Field | Description |
| --- | --- |
| `allowed` | Whether the request may proceed. A rejected request consumes nothing |
| `limit` | The configured limit (bucket capacity for token bucket) |
| `remaining` | Whole units still available after this decision, never negative |
| `resetAt` | Epoch ms when the current window ends, or when the bucket is full again |
| `retryAfterMs` | `0` if allowed, otherwise how long to wait before the same request can succeed |

### `rateLimit(options)`

Returns middleware with the `(req, res, next)` signature. It works with Express and with plain
`node:http` servers, and does not import either.

| Option | Default | Description |
| --- | --- | --- |
| `limiter` | required | Anything with a `consume(key, cost)` method, synchronous or returning a promise |
| `keyGenerator(req)` | client address | Identifies the caller |
| `cost(req)` | `1` | Cost of the request |
| `skip(req)` | none | Return `true` to bypass the limiter |
| `headers` | `true` | Set `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` |
| `onLimited(req, res, result)` | 429 with a JSON body | Custom response for rejected requests |
| `now` | `Date.now` | Clock used for `RateLimit-Reset` |

The headers follow the three-field form of the IETF draft *RateLimit header fields for HTTP*
(draft-ietf-httpapi-ratelimit-headers-06). Rejected requests also get `Retry-After`. If the
limiter or a callback fails, the error goes to `next(error)`: a broken limiter becomes a visible
server error instead of silently admitting everything.

## Design notes

- **Algorithms are pure functions.** Each one maps `(state, now, cost, config)` to a decision and a
  new state. They never read the clock or a store, which makes them testable with plain values and
  reusable with a different store.
- **The clock is injected.** Tests drive time with a fake clock, so nothing sleeps and timing
  behaviour is asserted to the millisecond.
- **No timers.** Expired entries are dropped when read, and every 1,000 writes the store sweeps
  itself once. The cost is constant on average, and a process using the library can always exit.
- **Memory is bounded.** Beyond `maxKeys`, expired entries are evicted first, then the least
  recently written. The trade-off is explicit: an evicted key starts over with a full quota.
- **Rejected requests consume nothing.** A caller who keeps retrying while limited does not push
  their own recovery further away.
- **Oracle testing.** For fixed window and token bucket, 10,000 random events are replayed through
  the library and through deliberately naive reference implementations that keep the full request
  history; every decision must match. The token bucket reference uses scaled integer arithmetic,
  so it also checks the library's floating-point handling. Sliding window is checked against the
  invariant it guarantees: never more than the limit inside one aligned window.

## Development

Requires Node.js 22.12 or newer for development (the library itself has no runtime requirements beyond ES2022).

```bash
npm install
npm run check
```

| Script | What it does |
| --- | --- |
| `npm test` | Runs the test suite |
| `npm run coverage` | Tests with coverage and thresholds |
| `npm run lint` | ESLint with type-aware rules |
| `npm run typecheck` | Type-checks source, tests, scripts and the example |
| `npm run build` | Compiles `src/` to `dist/` with type declarations |
| `npm run check` | Lint, type-check, coverage and build; this is what CI runs |
| `npm run simulate` | Prints the enforcement tables above |
| `npm run benchmark` | Prints the throughput table above |
| `npm run example` | Starts the Express example on port 3000 |

## Project structure

```text
src/
├── index.ts               # public exports
├── types.ts               # public and internal types
├── limiter.ts             # createRateLimiter: validation, algorithm + store + clock
├── store.ts               # bounded in-memory store with lazy expiry
├── middleware.ts          # rateLimit: HTTP middleware
├── errors.ts              # validation helpers
└── algorithms/
    ├── fixed-window.ts
    ├── sliding-window.ts
    └── token-bucket.ts
test/
├── helpers/               # fake clock, seeded random generator, reference implementations
└── *.test.ts
scripts/
├── benchmark.ts
└── simulate.ts
examples/
└── express-server.ts
```

## Limitations

- State lives in one process. Several server instances each enforce the limit separately.
- A key evicted because of `maxKeys` gets a fresh quota; size the bound above the number of
  concurrently active callers.
- The sliding window counter is an approximation and can admit slightly more than the limit over a
  rolling window (8% in the random-traffic simulation).
- For the sliding window, `retryAfterMs` is a lower bound when the current window alone is already
  full.
