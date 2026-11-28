/**
 * Checks that an option is a finite number greater than zero.
 *
 * @throws TypeError naming the option
 */
export function assertPositiveNumber (name: string, value: unknown): asserts value is number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new TypeError(`${name} must be a finite number greater than 0, got ${String(value)}`)
  }
}

/**
 * Checks that an option is an integer greater than zero.
 *
 * @throws TypeError naming the option
 */
export function assertPositiveInteger (name: string, value: unknown): asserts value is number {
  assertPositiveNumber(name, value)
  if (!Number.isInteger(value)) {
    throw new TypeError(`${name} must be an integer, got ${String(value)}`)
  }
}

/**
 * Checks the cost of a single request. A cost above `max` could never be
 * admitted, which is a programming error rather than a rate-limit event.
 *
 * @throws RangeError
 */
export function assertValidCost (cost: number, max: number): void {
  if (typeof cost !== 'number' || !Number.isFinite(cost) || cost <= 0) {
    throw new RangeError(`cost must be a finite number greater than 0, got ${String(cost)}`)
  }
  if (cost > max) {
    throw new RangeError(`cost ${cost} can never be admitted: the maximum is ${max}`)
  }
}
