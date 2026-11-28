// Measures how many decisions per second each algorithm makes.
// Run with: npm run benchmark

import { cpus } from 'node:os'
import { createRateLimiter, type Algorithm } from '../src/index.js'

const ALGORITHMS: Algorithm[] = ['fixed-window', 'sliding-window', 'token-bucket']
const KEYS = Array.from({ length: 1000 }, (_, index) => `client-${index}`)
const WARMUP_CALLS = 200_000
const MEASURED_CALLS = 2_000_000
const ROUNDS = 5

/** Runs `calls` decisions and returns the elapsed time in nanoseconds. */
function run (algorithm: Algorithm, calls: number): number {
  let time = 0
  const limiter = createRateLimiter({ algorithm, limit: 100, windowMs: 60_000, now: () => time })
  let admitted = 0

  const start = process.hrtime.bigint()
  for (let i = 0; i < calls; i++) {
    // One millisecond per 100 calls: each key is hit about 2,000 times per
    // simulated minute, so both the allowed and the rejected path are measured.
    if (i % 100 === 0) time++
    if (limiter.consume(KEYS[i % KEYS.length] as string).allowed) admitted++
  }
  const elapsed = Number(process.hrtime.bigint() - start)

  if (admitted === 0 || admitted === calls) {
    throw new Error('The benchmark must exercise both outcomes')
  }
  return elapsed
}

function median (values: number[]): number {
  return [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] as number
}

console.log(`Node.js ${process.version} on ${cpus()[0]?.model ?? 'unknown CPU'}`)
console.log(`${MEASURED_CALLS.toLocaleString('en-US')} decisions over ${KEYS.length.toLocaleString('en-US')} keys, median of ${ROUNDS} rounds\n`)
console.log('| Algorithm | Decisions per second | Time per decision |')
console.log('| --- | ---: | ---: |')

for (const algorithm of ALGORITHMS) {
  run(algorithm, WARMUP_CALLS)

  const elapsed = median(Array.from({ length: ROUNDS }, () => run(algorithm, MEASURED_CALLS)))
  const perSecond = Math.round(MEASURED_CALLS / (elapsed / 1e9))
  const nanoseconds = Math.round(elapsed / MEASURED_CALLS)

  console.log(`| ${algorithm} | ${perSecond.toLocaleString('en-US')} | ${nanoseconds} ns |`)
}
