import { afterEach, describe, expect, it, vi } from 'vitest'
import { debouncedSearch } from '../debouncedSearch'
afterEach(() => vi.useRealTimers())
describe('search lifecycle', () => {
  it('clearing cancels a scheduled search and an already running search', async () => {
    vi.useFakeTimers()
    let resolve!: (value: string[]) => void
    const search = vi.fn((_query: string, _signal: AbortSignal, _limit: number) =>
      new Promise<string[]>(r => { resolve = r })), publish = vi.fn()
    const runner = debouncedSearch(search, publish)
    runner.update('a'); runner.update('')
    await vi.runAllTimersAsync()
    expect(search).not.toHaveBeenCalled()
    runner.update('a')
    await vi.advanceTimersByTimeAsync(300)
    const signal = search.mock.calls[0][1] as AbortSignal
    runner.update('')
    expect(signal.aborted).toBe(true)
    resolve(['stale'])
    await vi.runAllTimersAsync()
    expect(publish.mock.lastCall?.[0]).toMatchObject({ results: [], isSearching: false, hasSearched: false })
  })
  it('ignores an obsolete response during debounce, caps results and disposes pending work', async () => {
    vi.useFakeTimers()
    const resolvers: ((values: string[]) => void)[] = []
    const search = vi.fn(() => new Promise<string[]>(r => resolvers.push(r))), publish = vi.fn()
    const runner = debouncedSearch(search, publish)
    runner.update('old'); await vi.advanceTimersByTimeAsync(300)
    runner.update('new', 2)
    resolvers[0](['old']); await vi.advanceTimersByTimeAsync(0)
    expect(publish.mock.lastCall?.[0].results).toEqual([])
    await vi.advanceTimersByTimeAsync(300)
    resolvers[1](['a', 'b', 'c']); await vi.advanceTimersByTimeAsync(0)
    expect(publish.mock.lastCall?.[0]).toMatchObject({ results: ['a', 'b'], hasMore: true, isSearching: false })
    runner.update('never'); runner.dispose()
    await vi.runAllTimersAsync()
    expect(search).toHaveBeenCalledTimes(2)
  })
})
