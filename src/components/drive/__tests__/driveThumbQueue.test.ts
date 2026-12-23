import { describe, it, expect } from 'vitest'
import { enqueueThumbLoad, MAX_CONCURRENT_THUMBS } from '../DriveThumb'

describe('DriveThumb enqueueThumbLoad (W-UX-12)', () => {
  it('limita la concorrenza a MAX_CONCURRENT_THUMBS e svuota la coda al completamento', async () => {
    let running = 0
    let maxRunning = 0
    let completed = 0
    const resolvers: Array<() => void> = []

    const cancels: Array<() => void> = []
    for (let i = 0; i < 10; i++) {
      cancels.push(
        enqueueThumbLoad(async () => {
          running++
          if (running > maxRunning) maxRunning = running
          await new Promise<void>((resolve) => resolvers.push(resolve))
          running--
          completed++
        }),
      )
    }

    expect(running).toBe(MAX_CONCURRENT_THUMBS)
    expect(maxRunning).toBe(MAX_CONCURRENT_THUMBS)

    while (completed < 10) {
      const next = resolvers.shift()
      expect(next).toBeDefined()
      next!()
      await Promise.resolve()
      await Promise.resolve()
    }

    expect(maxRunning).toBe(MAX_CONCURRENT_THUMBS)
    expect(completed).toBe(10)
    expect(running).toBe(0)
    cancels.forEach((c) => c())
  })

  it('annullare un task ancora in coda impedisce che venga avviato', async () => {
    const resolvers: Array<() => void> = []
    let skippedRan = false

    for (let i = 0; i < MAX_CONCURRENT_THUMBS; i++) {
      enqueueThumbLoad(() => new Promise<void>((resolve) => resolvers.push(resolve)))
    }
    const cancelQueued = enqueueThumbLoad(async () => {
      skippedRan = true
    })
    cancelQueued()

    while (resolvers.length > 0) {
      resolvers.shift()!()
      await Promise.resolve()
      await Promise.resolve()
    }

    expect(skippedRan).toBe(false)
  })
})
