import { describe, expect, it } from 'vitest'
import { MemoryStore } from '../src/store.js'

describe('MemoryStore', () => {
  it('returns what was stored until it expires', () => {
    const store = new MemoryStore<string>(10)
    store.set('a', 'value', 100, 0)

    expect(store.get('a', 99)).toBe('value')
    expect(store.get('missing', 0)).toBeUndefined()
  })

  it('drops an expired entry when it is read', () => {
    const store = new MemoryStore<string>(10)
    store.set('a', 'value', 100, 0)

    expect(store.get('a', 100)).toBeUndefined()
    expect(store.size).toBe(0)
  })

  it('does not keep an entry that is already expired when written', () => {
    const store = new MemoryStore<string>(10)
    store.set('a', 'old', 500, 0)

    store.set('a', 'new', 100, 100)

    expect(store.size).toBe(0)
  })

  it('deletes entries on request', () => {
    const store = new MemoryStore<string>(10)
    store.set('a', 'value', 100, 0)

    store.delete('a')
    store.delete('never-existed')

    expect(store.size).toBe(0)
  })

  it('sweeps expired entries every 1000 writes', () => {
    const store = new MemoryStore<number>(10_000)
    for (let i = 0; i < 500; i++) store.set(`short-${i}`, i, 10, 0)
    for (let i = 0; i < 499; i++) store.set(`long-${i}`, i, 1_000_000, 0)

    // Nothing has been read, so the expired entries are still there.
    expect(store.size).toBe(999)

    store.set('trigger', 0, 1_000_000, 50)

    expect(store.size).toBe(500)
    expect(store.get('long-0', 50)).toBe(0)
  })

  it('evicts the least recently written entry when full', () => {
    const store = new MemoryStore<string>(3)
    store.set('a', '1', 1000, 0)
    store.set('b', '2', 1000, 0)
    store.set('c', '3', 1000, 0)

    // Rewriting 'a' makes 'b' the oldest.
    store.set('a', '1b', 1000, 0)
    store.set('d', '4', 1000, 0)

    expect(store.size).toBe(3)
    expect(store.get('b', 0)).toBeUndefined()
    expect(store.get('a', 0)).toBe('1b')
    expect(store.get('c', 0)).toBe('3')
    expect(store.get('d', 0)).toBe('4')
  })

  it('evicts expired entries before live ones', () => {
    const store = new MemoryStore<string>(3)
    store.set('live-old', '1', 1000, 0)
    store.set('expiring', '2', 10, 0)
    store.set('live-new', '3', 1000, 0)

    store.set('incoming', '4', 1000, 50)

    expect(store.size).toBe(3)
    expect(store.get('live-old', 50)).toBe('1')
    expect(store.get('expiring', 50)).toBeUndefined()
  })

  it('never grows beyond maxKeys', () => {
    const store = new MemoryStore<number>(50)

    for (let i = 0; i < 5000; i++) store.set(`key-${i}`, i, 1_000_000, 0)

    expect(store.size).toBe(50)
    expect(store.get('key-4999', 0)).toBe(4999)
    expect(store.get('key-4949', 0)).toBeUndefined()
  })
})
