import { useEffect, useState } from 'react'

/** Safe check for `prefers-reduced-motion: reduce` (SSR/Node returns false). */
export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

/** Returns 0ms when reduced motion is active or delay is non-positive. */
export function resolveExitDelay(exitMs: number, reduced: boolean): number {
  return reduced || exitMs <= 0 ? 0 : exitMs
}

/**
 * Keeps an element mounted during its exit animation before unmounting.
 * Immediately unmounts when `prefers-reduced-motion: reduce` is enabled.
 */
export function usePresence(
  open: boolean,
  exitMs = 150,
): { mounted: boolean; state: 'open' | 'closing' } {
  const [mounted, setMounted] = useState(open)

  useEffect(() => {
    if (open) {
      setMounted(true)
      return
    }
    if (!mounted) return
    const delay = resolveExitDelay(exitMs, prefersReducedMotion())
    if (delay === 0 || typeof window === 'undefined') {
      setMounted(false)
      return
    }
    const timer = window.setTimeout(() => setMounted(false), delay)
    return () => window.clearTimeout(timer)
  }, [open, mounted, exitMs])

  return {
    mounted: open || mounted,
    state: open ? 'open' : 'closing',
  }
}
