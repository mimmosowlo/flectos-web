export interface SearchState<T> {
  results: T[]
  isSearching: boolean
  hasSearched: boolean
  hasMore: boolean
  failed: boolean
}
export function emptySearch<T>(): SearchState<T> {
  return { results: [], isSearching: false, hasSearched: false, hasMore: false, failed: false }
}

/** Invalidate immediately on typing, clear or unmount, even if a read cannot abort. */
export function debouncedSearch<T>(
  search: (query: string, signal: AbortSignal, limit: number) => Promise<T[]>,
  publish: (state: SearchState<T>) => void,
) {
  let generation = 0, timer: ReturnType<typeof setTimeout> | undefined, controller: AbortController | undefined
  const cancel = () => { generation++; clearTimeout(timer); controller?.abort() }
  return {
    update(query: string, limit = 200, delay = 300) {
      cancel()
      const version = generation
      publish({ ...emptySearch(), isSearching: !!query.trim() })
      if (!query.trim()) return
      const current = new AbortController()
      controller = current
      timer = setTimeout(async () => {
        try {
          const found = await search(query, current.signal, limit + 1)
          if (generation !== version) return
          publish({ results: found.slice(0, limit), isSearching: false, hasSearched: true,
            hasMore: found.length > limit, failed: false })
        } catch {
          if (generation !== version) return
          publish({ ...emptySearch(), hasSearched: true, failed: true })
        }
      }, delay)
    },
    dispose: cancel,
  }
}
