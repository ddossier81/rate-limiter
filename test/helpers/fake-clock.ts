export interface FakeClock {
  /** Current time in epoch milliseconds. Pass this as the limiter's `now`. */
  now: () => number
  advance: (ms: number) => void
  set: (ms: number) => void
}

/** A clock that only moves when a test tells it to. */
export function createClock (start = 0): FakeClock {
  let time = start

  return {
    now: () => time,
    advance: (ms) => { time += ms },
    set: (ms) => { time = ms }
  }
}
