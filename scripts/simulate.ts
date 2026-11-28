// Replays four traffic shapes through each algorithm and measures how strictly
// the limit is enforced over a true rolling window.
// Run with: npm run simulate

import { createRateLimiter, type Algorithm } from '../src/index.js'
import { mulberry32 } from '../test/helpers/prng.js'

const ALGORITHMS: Algorithm[] = ['fixed-window', 'sliding-window', 'token-bucket']
const LIMIT = 100
const WINDOW_MS = 10_000
const DURATION_MS = 120_000
const SEED = 42

interface Pattern {
  name: string
  description: string
  /** Request timestamps in milliseconds, ascending. */
  requests: number[]
}

/** One request every 50 ms: twice the allowed rate. */
function steady (): number[] {
  const times = []
  for (let t = 0; t < DURATION_MS; t += 50) times.push(t)
  return times
}

/** A full limit just before each window boundary and another just after it. */
function boundaryBurst (): number[] {
  const times = []
  for (let boundary = WINDOW_MS; boundary < DURATION_MS; boundary += WINDOW_MS) {
    for (let t = boundary - LIMIT; t < boundary + LIMIT; t++) times.push(t)
  }
  return times
}

/** Poisson arrivals averaging 15 requests per second. */
function random (): number[] {
  const next = mulberry32(SEED)
  const times = []
  let t = 0
  while (true) {
    t += -Math.log(1 - next()) * (1000 / 15)
    if (t >= DURATION_MS) return times
    times.push(Math.floor(t))
  }
}

/** 30 seconds of silence, then 300 requests within one second, repeated. */
function idleThenBurst (): number[] {
  const times = []
  for (let start = 30_000; start + 1000 <= DURATION_MS; start += 31_000) {
    for (let i = 0; i < 300; i++) times.push(start + Math.floor(i * 1000 / 300))
  }
  return times
}

const patterns: Pattern[] = [
  { name: 'steady', description: 'one request every 50 ms (twice the allowed rate)', requests: steady() },
  { name: 'boundary burst', description: '100 requests right before and 100 right after each window boundary', requests: boundaryBurst() },
  { name: 'random', description: 'Poisson arrivals averaging 15 requests per second', requests: random() },
  { name: 'idle then burst', description: '30 s of silence, then 300 requests within 1 s, repeated', requests: idleThenBurst() }
]

/** Returns the timestamps of the requests the algorithm admitted. */
function replay (algorithm: Algorithm, requests: number[]): number[] {
  let time = 0
  const limiter = createRateLimiter({ algorithm, limit: LIMIT, windowMs: WINDOW_MS, now: () => time })

  return requests.filter((timestamp) => {
    time = timestamp
    return limiter.consume('client').allowed
  })
}

/** Largest number of timestamps inside any half-open span of WINDOW_MS. */
function worstRollingWindow (admitted: number[]): number {
  let worst = 0
  let oldest = 0

  admitted.forEach((timestamp, newest) => {
    while (timestamp - (admitted[oldest] as number) >= WINDOW_MS) oldest++
    worst = Math.max(worst, newest - oldest + 1)
  })
  return worst
}

console.log(`Limit: ${LIMIT} requests per ${WINDOW_MS / 1000} s, simulated for ${DURATION_MS / 1000} s, one client.`)
console.log('"Worst window" is the most requests admitted inside any rolling 10 s span.\n')

for (const pattern of patterns) {
  console.log(`**${pattern.name}**: ${pattern.description}\n`)
  console.log('| Algorithm | Sent | Admitted | Worst window | Over the limit |')
  console.log('| --- | ---: | ---: | ---: | ---: |')

  for (const algorithm of ALGORITHMS) {
    const admitted = replay(algorithm, pattern.requests)
    const worst = worstRollingWindow(admitted)
    const overshoot = Math.max(0, Math.round((worst / LIMIT - 1) * 100))

    console.log(`| ${algorithm} | ${pattern.requests.length} | ${admitted.length} | ${worst} | ${overshoot}% |`)
  }
  console.log()
}
