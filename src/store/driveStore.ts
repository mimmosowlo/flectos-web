import { create } from 'zustand'
import { useUpgradeStore } from './upgradeStore'
import {
  fetchManifest, putManifest, uploadFileBlob, deleteFileBlob, driveServer, MAX_FILE_BYTES,
} from '../lib/drive/driveService'
import { createShareLink } from '../lib/drive/share'
import {
  emptyManifest, addEntry, removeEntry, renameEntry, moveEntry, normFolder, referencedChunkShas,
  renameFolder as renameFolderOp, folderEntries,
  type DriveManifest, type DriveEntry,
} from '../lib/drive/manifest'

interface UploadResult {
  uploaded: number
  quotaHit: boolean
  tooLarge: string[]
  failed: number
  error?: string // messaggio del primo fallimento reale (per diagnosi in UI)
}

// Avanzamento upload del file corrente (per file grandi = tanti chunk).
export interface UploadProgress {
  name: string
  done: number
  total: number
  index: number // n. file nella coda (1-based)
  count: number // file totali nella coda
}

interface DriveState {
  manifest: DriveManifest | null
  manifestSha: string | null
  loaded: boolean
  loading: boolean
  folder: string
  progress: UploadProgress | null
  load: () => Promise<void>
  setFolder: (folder: string) => void
  uploadFiles: (files: File[]) => Promise<UploadResult>
  remove: (entry: DriveEntry) => Promise<void>
  rename: (entry: DriveEntry, name: string) => Promise<void>
  move: (entry: DriveEntry, folder: string) => Promise<void>
  share: (entry: DriveEntry) => Promise<string>
  removeMany: (entries: DriveEntry[]) => Promise<void>
  moveMany: (entries: DriveEntry[], folder: string) => Promise<void>
  renameFolder: (path: string, newName: string) => Promise<void>
  deleteFolder: (path: string) => Promise<void>
}

export const useDriveStore = create<DriveState>((set, get) => ({
  manifest: null,
  manifestSha: null,
  loaded: false,
  loading: false,
  folder: '/',
  progress: null,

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

    for (let i = 0; i < files.length; i++) {
      const file = files[i]
      try {
        const d = await uploadFileBlob(file, (done, total) =>
          set({ progress: { name: file.name, done, total, index: i + 1, count: files.length } }),
        )
        const entry: DriveEntry = {
          id: crypto.randomUUID(),
          name: d.name,
          folder,
          size: d.size,
          mime: d.mime,
          createdAt: Math.floor(Date.now() / 1000),
          key: d.key,
          chunks: d.chunks,
        }
        manifest = addEntry(manifest, entry)
        out.uploaded++
      } catch (e) {
        // Chunk già caricati per QUESTO file e non referenziati altrove → GC.
        const up = (e as { uploadedChunks?: string[] }).uploadedChunks
        if (up?.length) {
          const ref = referencedChunkShas(manifest)
          for (const sha of up) if (!ref.has(sha)) void deleteFileBlob(sha)
        }
        const m = e instanceof Error ? e.message : ''
        if (m === 'file_too_large') {
          out.tooLarge.push(file.name)
        } else if (m.includes('402')) {
          out.quotaHit = true
          break // spazio esaurito: fermati e offri l'upgrade
        } else {
          out.failed++
          if (!out.error) out.error = m || 'errore sconosciuto'
        }
      }
    }
    set({ progress: null })

    if (out.uploaded > 0) {
      const old = get().manifestSha
      try {
        const sha = await putManifest(manifest)
        set({ manifest, manifestSha: sha })
        if (old && old !== sha) void deleteFileBlob(old)
      } catch (e) {
        out.failed += out.uploaded
        out.uploaded = 0
        out.error = e instanceof Error ? e.message : 'salvataggio manifest fallito'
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
    // Cancella i chunk del file solo se nessun'altra entry li referenzia (dedup).
    const stillRef = referencedChunkShas(next)
    for (const c of entry.chunks) if (!stillRef.has(c.sha256)) void deleteFileBlob(c.sha256)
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

  share: async (entry) => (await createShareLink(entry, driveServer())).url,

  // Azioni bulk: applicano più operazioni al manifest e salvano UNA volta sola.
  removeMany: async (entries) => {
    if (entries.length === 0) return
    let next = get().manifest ?? emptyManifest()
    for (const e of entries) next = removeEntry(next, e.id)
    const old = get().manifestSha
    const sha = await putManifest(next)
    set({ manifest: next, manifestSha: sha })
    if (old && old !== sha) void deleteFileBlob(old)
    const stillRef = referencedChunkShas(next)
    for (const e of entries) for (const c of e.chunks) if (!stillRef.has(c.sha256)) void deleteFileBlob(c.sha256)
  },

  moveMany: async (entries, folder) => {
    if (entries.length === 0) return
    let next = get().manifest ?? emptyManifest()
    for (const e of entries) next = moveEntry(next, e.id, folder)
    const old = get().manifestSha
    const sha = await putManifest(next)
    set({ manifest: next, manifestSha: sha })
    if (old && old !== sha) void deleteFileBlob(old)
  },

  renameFolder: async (path, newName) => {
    const cur = get().manifest ?? emptyManifest()
    const next = renameFolderOp(cur, path, newName)
    if (next === cur) return
    const old = get().manifestSha
    const sha = await putManifest(next)
    set({ manifest: next, manifestSha: sha })
    if (old && old !== sha) void deleteFileBlob(old)
    // Se siamo dentro la cartella rinominata (o una sua sotto), torna alla root.
    const from = normFolder(path)
    if (get().folder === from || get().folder.startsWith(from + '/')) set({ folder: '/' })
  },

  deleteFolder: async (path) => {
    const cur = get().manifest ?? emptyManifest()
    const p = normFolder(path)
    await get().removeMany(folderEntries(cur, p))
    if (get().folder === p || get().folder.startsWith(p + '/')) set({ folder: '/' })
  },
}))

export { MAX_FILE_BYTES }
