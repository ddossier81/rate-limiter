/** How many writes pass between two full sweeps for expired entries. */
const SWEEP_INTERVAL = 1000

interface Entry<State> {
  state: State
  expiresAt: number
}

/**
 * In-memory key/value store with expiry and a hard bound on its size.
 *
 * It uses no timers. Expired entries are dropped when they are read, and every
 * {@link SWEEP_INTERVAL} writes the whole map is swept once, which keeps the
 * cost per operation constant on average and lets the process exit freely.
 *
 * When the bound is exceeded, the least recently written entry is evicted. An
 * evicted key starts over with a full quota, so `maxKeys` should be larger
 * than the number of keys that are active at the same time.
 */
export class MemoryStore<State> {
  readonly #entries = new Map<string, Entry<State>>()
  readonly #maxKeys: number
  #writes = 0

  constructor (maxKeys: number) {
    this.#maxKeys = maxKeys
  }

  /** Returns the state for `key`, or undefined if it is missing or expired. */
  get (key: string, now: number): State | undefined {
    const entry = this.#entries.get(key)

    if (entry === undefined) {
      return undefined
    }
    if (entry.expiresAt <= now) {
      this.#entries.delete(key)
      return undefined
    }
    return entry.state
  }

  /** Stores the state for `key` until `expiresAt`. */
  set (key: string, state: State, expiresAt: number, now: number): void {
    this.#writes++
    if (this.#writes % SWEEP_INTERVAL === 0) {
      this.#sweep(now)
    }

    // Deleting first moves the key to the end of the map's iteration order,
    // which makes that order "least recently written first".
    this.#entries.delete(key)
    if (expiresAt <= now) {
      return
    }
    this.#entries.set(key, { state, expiresAt })

    if (this.#entries.size > this.#maxKeys) {
      this.#evict(now)
    }
  }

  delete (key: string): void {
    this.#entries.delete(key)
  }

  get size (): number {
    return this.#entries.size
  }

  #sweep (now: number): void {
    for (const [key, entry] of this.#entries) {
      if (entry.expiresAt <= now) {
        this.#entries.delete(key)
      }
    }
  }

  /** Makes room: expired entries go first, then the least recently written. */
  #evict (now: number): void {
    this.#sweep(now)

    for (const key of this.#entries.keys()) {
      if (this.#entries.size <= this.#maxKeys) {
        break
      }
      this.#entries.delete(key)
    }
  }
}
