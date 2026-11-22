import { createJSONStorage, type PersistOptions, type PersistStorage } from 'zustand/middleware'
import { useAuthStore } from './authStore'
import { createEncryptedStorage, hasUnreadableBlob } from '../lib/crypto/encryptedStorage'

/** Safe during circular module initialization; the next key-ready rehydrate
 * supplies the authenticated owner once authStore has finished initializing. */
export function activePersistenceOwner(): string {
  try { return useAuthStore.getState().publicKey } catch { return '' }
}

interface Hooks<S> {
  merge?: (persisted: Partial<S> | undefined, current: S) => S
  onRehydrateStorage?: (state: S) => ((state?: S, error?: unknown) => void) | void
}

/** Zustand's default merge retains the previous identity when getItem returns
 * null (new/locked account). Reset data without invoking persist.setState, then
 * merge only fields belonging to this store. The wrapper also binds asynchronous
 * reads and completion callbacks to the identity that initiated them.
 *
 * The serialized format stays unchanged: read markers live only in a WeakMap.
 */
export function identityScopedPersist<S extends object>(
  name: string,
  defaults: () => Partial<S>,
  hooks: Hooks<S> = {},
): Pick<PersistOptions<S, Partial<S>>, 'storage' | 'merge' | 'onRehydrateStorage'> {
  // Lazy initialization avoids the authStore -> profile -> encryptedStorage
  // module cycle. No crypto/storage dependency is touched during store creation.
  let backing: PersistStorage<Partial<S>> | undefined
  const backingStorage = () => backing ??= createJSONStorage<Partial<S>>(createEncryptedStorage)!
  const reads = new WeakMap<object, { owner: string; data: Partial<S> | undefined }>()
  const session = new Map<string, Partial<S>>()
  let memoryOwner: string | undefined
  let memoryLocked = false
  const resetData = (current: S) => { Object.assign(current, defaults()) }
  const snapshot = (current: S): Partial<S> => {
    const data: Partial<S> = {}
    for (const key of Object.keys(defaults()) as (keyof S)[]) data[key] = current[key]
    // These are JSON-backed metadata stores; cache data only, never actions.
    return JSON.parse(JSON.stringify(data)) as Partial<S>
  }
  const lockedNow = () => {
    try { return hasUnreadableBlob(name) } catch { return false }
  }
  const alignIdentity = (current: S, owner: string, locked: boolean) => {
    if (!owner) {
      session.clear()
      resetData(current)
    } else if (memoryOwner !== owner) {
      if (memoryOwner && !memoryLocked) session.set(memoryOwner, snapshot(current))
      Object.assign(current, defaults(), locked ? {} : session.get(owner))
    }
    if (locked) { session.delete(owner); resetData(current) }
    memoryOwner = owner
    memoryLocked = locked
  }
  const storage: PersistStorage<Partial<S>> = {
    async getItem(key) {
      const owner = activePersistenceOwner()
      await Promise.resolve() // allow circular module initialization to finish
      // Logged-out reads must not restore a former account's unscoped legacy blob.
      const stored = owner && owner === activePersistenceOwner() ? await backingStorage().getItem(key) : null
      const marker = {}
      reads.set(marker, { owner, data: stored?.state })
      return { state: marker, version: stored?.version ?? 0 }
    },
    setItem: (key, value) => activePersistenceOwner() ? backingStorage().setItem(key, value) : undefined,
    removeItem: key => activePersistenceOwner() ? backingStorage().removeItem(key) : undefined,
  }
  return {
    storage,
    onRehydrateStorage: current => {
      const owner = activePersistenceOwner()
      alignIdentity(current, owner, lockedNow())
      const finish = hooks.onRehydrateStorage?.(current)
      return (state, error) => {
        // In particular, an old block-list read must not mark B hydrated.
        if (owner !== activePersistenceOwner() || memoryOwner !== owner) return
        finish?.(state, error)
      }
    },
    merge: (persisted, current) => {
      const read = persisted && typeof persisted === 'object' ? reads.get(persisted) : undefined
      const owner = activePersistenceOwner()
      if (read && read.owner !== owner) {
        alignIdentity(current, owner, lockedNow())
        return current
      }
      alignIdentity(current, owner, lockedNow())
      const data = read?.data
      if (hooks.merge) return hooks.merge(data, current)
      // A missing blob can mean fresh metadata is queued before the first key
      // arrives. Preserve this identity's edits; alignIdentity already removed
      // foreign/locked state and restored only its own session cache.
      if (data === undefined) return { ...current }
      const fresh = defaults()
      const restored: Partial<S> = { ...fresh }
      // Restore data fields only; serialized input cannot replace store actions.
      if (data && typeof data === 'object') {
        for (const key of Object.keys(fresh) as (keyof S)[]) {
          if (Object.prototype.hasOwnProperty.call(data, key)) restored[key] = data[key]
        }
      }
      return { ...current, ...restored }
    },
  }
}
