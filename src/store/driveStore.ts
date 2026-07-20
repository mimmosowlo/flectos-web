import { create } from 'zustand'
import { useUpgradeStore } from './upgradeStore'
import {
  fetchManifest, putManifest, uploadFileBlob, deleteFileBlob, MAX_FILE_BYTES,
} from '../lib/drive/driveService'
import {
  emptyManifest, addEntry, removeEntry, renameEntry, moveEntry, normFolder,
  type DriveManifest, type DriveEntry,
} from '../lib/drive/manifest'

interface UploadResult {
  uploaded: number
  quotaHit: boolean
  tooLarge: string[]
  failed: number
}

interface DriveState {
  manifest: DriveManifest | null
  manifestSha: string | null
  loaded: boolean
  loading: boolean
  folder: string
  load: () => Promise<void>
  setFolder: (folder: string) => void
  uploadFiles: (files: File[]) => Promise<UploadResult>
  remove: (entry: DriveEntry) => Promise<void>
  rename: (entry: DriveEntry, name: string) => Promise<void>
  move: (entry: DriveEntry, folder: string) => Promise<void>
}

export const useDriveStore = create<DriveState>((set, get) => ({
  manifest: null,
  manifestSha: null,
  loaded: false,
  loading: false,
  folder: '/',

  load: async () => {
    set({ loading: true })
    const res = await fetchManifest().catch(() => null)
    set({
      manifest: res?.manifest ?? emptyManifest(),
      manifestSha: res?.sha ?? null,
      loaded: true,
      loading: false,
    })
  },

  setFolder: (folder) => set({ folder: normFolder(folder) }),

  // Persiste il manifest e ripulisce il vecchio blob manifest.
  uploadFiles: async (files) => {
    const out: UploadResult = { uploaded: 0, quotaHit: false, tooLarge: [], failed: 0 }
    let manifest = get().manifest ?? emptyManifest()
    const folder = get().folder

    for (const file of files) {
      try {
        const d = await uploadFileBlob(file)
        const entry: DriveEntry = {
          id: crypto.randomUUID(),
          name: d.name,
          folder,
          sha256: d.sha256,
          size: d.size,
          mime: d.mime,
          createdAt: Math.floor(Date.now() / 1000),
          key: d.key,
        }
        manifest = addEntry(manifest, entry)
        out.uploaded++
      } catch (e) {
        const m = e instanceof Error ? e.message : ''
        if (m === 'file_too_large') {
          out.tooLarge.push(file.name)
        } else if (m.includes('402')) {
          out.quotaHit = true
          break // spazio esaurito: fermati e offri l'upgrade
        } else {
          out.failed++
        }
      }
    }

    if (out.uploaded > 0) {
      const old = get().manifestSha
      try {
        const sha = await putManifest(manifest)
        set({ manifest, manifestSha: sha })
        if (old && old !== sha) void deleteFileBlob(old)
      } catch {
        out.failed += out.uploaded
        out.uploaded = 0
      }
    }
    if (out.quotaHit) useUpgradeStore.getState().show(() => void get().uploadFiles(files))
    return out
  },

  remove: async (entry) => {
    const cur = get().manifest ?? emptyManifest()
    const next = removeEntry(cur, entry.id)
    const old = get().manifestSha
    const sha = await putManifest(next)
    set({ manifest: next, manifestSha: sha })
    if (old && old !== sha) void deleteFileBlob(old)
    // Cancella il blob del file solo se nessun'altra entry lo referenzia.
    if (!next.files.some((f) => f.sha256 === entry.sha256)) void deleteFileBlob(entry.sha256)
  },

  rename: async (entry, name) => {
    const next = renameEntry(get().manifest ?? emptyManifest(), entry.id, name)
    const old = get().manifestSha
    const sha = await putManifest(next)
    set({ manifest: next, manifestSha: sha })
    if (old && old !== sha) void deleteFileBlob(old)
  },

  move: async (entry, folder) => {
    const next = moveEntry(get().manifest ?? emptyManifest(), entry.id, folder)
    const old = get().manifestSha
    const sha = await putManifest(next)
    set({ manifest: next, manifestSha: sha })
    if (old && old !== sha) void deleteFileBlob(old)
  },
}))

export { MAX_FILE_BYTES }
