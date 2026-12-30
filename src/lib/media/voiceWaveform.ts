/**
 * Deterministic waveform bars in [0.22, 1.0] derived from a stable seed string.
 * Pure and synchronous so voice bubbles never trigger extra fetches or CORS reads.
 */
export function buildWaveformBars(seed: string, count = 24): number[] {
  const safeCount = Math.max(1, Math.floor(count))
  let h = 2166136261
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  const bars: number[] = []
  for (let i = 0; i < safeCount; i++) {
    h ^= i + 0x9e3779b9
    h = Math.imul(h, 2246822507)
    h ^= h >>> 13
    const raw = (h >>> 0) / 0xffffffff
    // Subtle speech-like envelope: softer edges, richer cadence in the middle
    const pos = safeCount > 1 ? i / (safeCount - 1) : 0.5
    const env = 0.68 + 0.32 * Math.sin(pos * Math.PI)
    const val = 0.22 + raw * 0.78 * env
    bars.push(Math.min(1, Math.max(0.22, Number(val.toFixed(3)))))
  }
  return bars
}

/** Formats audio playback time as `m:ss`, returning `'0:00'` for invalid values. */
export function formatAudioTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00'
  const total = Math.floor(seconds)
  const mins = Math.floor(total / 60)
  const secs = total % 60
  return `${mins}:${String(secs).padStart(2, '0')}`
}
