// Dedicated IndexedDB mailbox for Web Share Target payloads.
//
// Isolated in its own database (`flectos-share-target`) so schema upgrades never
// collide with `flectos-sw` (notification locale) or Dexie (chat database).
// Safe in non-browser/Node environments where `indexedDB` is undefined.

import { isShareRecordExpired, type StoredShareRecord } from './shareTargetPolicy'

const DB_NAME = 'flectos-share-target'
const STORE_NAME = 'pending'
const RECORD_KEY = 'latest'

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined'
}

function openShareDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE_NAME)) {
        req.result.createObjectStore(STORE_NAME)
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

export async function savePendingShareRecord(record: StoredShareRecord): Promise<void> {
  if (!hasIndexedDb()) return
  const db = await openShareDb()
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      tx.objectStore(STORE_NAME).put(record, RECORD_KEY)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
  } finally {
    db.close()
  }
}

export async function takePendingShareRecord(now = Date.now()): Promise<StoredShareRecord | null> {
  if (!hasIndexedDb()) return null
  const db = await openShareDb()
  try {
    const record = await new Promise<StoredShareRecord | null>((resolve, reject) => {
      let found: StoredShareRecord | null = null
      const tx = db.transaction(STORE_NAME, 'readwrite')
      const store = tx.objectStore(STORE_NAME)
      const getReq = store.get(RECORD_KEY)
      getReq.onsuccess = () => {
        found = (getReq.result as StoredShareRecord | undefined) ?? null
        if (found !== null) {
          store.delete(RECORD_KEY)
        }
      }
      tx.oncomplete = () => resolve(found)
      tx.onerror = () => reject(tx.error)
    })
    if (!record || isShareRecordExpired(record, now)) return null
    return record
  } finally {
    db.close()
  }
}

export async function clearPendingShareRecord(): Promise<void> {
  if (!hasIndexedDb()) return
  const db = await openShareDb()
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      tx.objectStore(STORE_NAME).delete(RECORD_KEY)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
  } finally {
    db.close()
  }
}

export async function purgeExpiredShareRecords(now = Date.now()): Promise<void> {
  if (!hasIndexedDb()) return
  const db = await openShareDb()
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      const store = tx.objectStore(STORE_NAME)
      const getReq = store.get(RECORD_KEY)
      getReq.onsuccess = () => {
        const record = getReq.result as StoredShareRecord | undefined
        if (record && isShareRecordExpired(record, now)) {
          store.delete(RECORD_KEY)
        }
      }
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
  } finally {
    db.close()
  }
}
