import { create } from 'zustand'
import { randomUUID } from '../lib/uuid'
import { useUpgradeStore } from './upgradeStore'
import { useAuthStore } from './authStore'
import { useSettingsStore } from './settingsStore'
import { indexChatAttachments, purgeExpiredAttachments } from '../lib/drive/attachments'
import {
  loadManifest, putManifest, repointManifest, uploadFileBlob, deleteFileBlob, driveServer, MAX_FILE_BYTES,
  dropResumeStates,
  type ManifestLoad,
} from '../lib/drive/driveService'
import { createShareLink, revokeShare as revokeShareBlob } from '../lib/drive/share'
import { sendShareDM } from '../lib/drive/shareSend'
import { recoverManifest } from '../lib/drive/recovery'
import { fetchDrivePointer } from '../lib/drive/pointer'
import {
  emptyManifest, addEntry, removeEntry, renameEntry, moveEntry, normFolder, referencedChunkShas,
  renameFolder as renameFolderOp, folderEntries, addShare, removeShare, ATTACHMENTS_FOLDER,
  type DriveManifest, type DriveEntry,
} from '../lib/drive/manifest'
import { t } from '../i18n'

interface UploadResult {
  uploaded: number
  quotaHit: boolean
  tooLarge: string[]
  failed: number
  error?: string // messaggio del primo fallimento reale (per diagnosi in UI)
  /** Almeno un fallimento è transitorio e il retry riprenderà da dove era. */
  resumable?: boolean
}

// Avanzamento upload del file corrente (per file grandi = tanti chunk).
export interface UploadProgress {
  name: string
  done: number
  total: number
  index: number // n. file nella coda (1-based)
  count: number // file totali nella coda
  /** Secondi di attesa chiesti dal server (429 con Retry-After), se in corso. */
  waitingSec?: number
}

interface DriveState {
  manifest: DriveManifest | null
  manifestSha: string | null
  // Sha del manifest IMMEDIATAMENTE precedente: tenuto vivo come rete di rollback
  // (viene messo in pointer.prev). Il "bisnonno" (2 generazioni fa) è GC'd al commit.
  manifestPrevSha: string | null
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
  shareToContact: (entry: DriveEntry, pubkey: string) => Promise<void>
  revokeShare: (sha: string) => Promise<void>
  removeMany: (entries: DriveEntry[]) => Promise<void>
  moveMany: (entries: DriveEntry[], folder: string) => Promise<void>
  renameFolder: (path: string, newName: string) => Promise<void>
  deleteFolder: (path: string) => Promise<void>
  undoable: DriveEntry[] | null // eliminati di recente, ripristinabili
  undoDelete: () => Promise<void>
  flushPendingGc: () => void // esegue subito la GC differita (es. su chiusura tab)
  /** Rinuncia alle riprese in corso e libera i loro chunk (chiusura pagina). */
  dropResumeChunks: () => void
  /** Azzera stato e timer pendenti in memoria (logout / cambio account). */
  reset: () => void
  resyncAttachments: () => Promise<void> // re-indicizza allegati e applica la retention (es. dopo un cambio del limite)
  // Manifest non caricato per un errore (puntatore/blob): la UI va in sola lettura
  // per non sovrascrivere il puntatore ai file reali con un manifest vuoto.
  loadError: 'unreachable' | 'invalid' | null
  // Recupero: prova a decifrare il manifest con la vecchia DB-key (localStorage).
  recoverDrive: () => Promise<'recovered' | 'no-key' | 'error'>
  // Ripristino: azzera il Drive (puntatore a manifest vuoto), elimina il vecchio blob.
  resetDrive: () => Promise<void>
}

const UNDO_MS = 8000

export const useDriveStore = create<DriveState>((set, get) => {
  // GC dei chunk differita: dà una finestra per l'undo. flushGc completa il batch
  // in sospeso (elimina i chunk non più referenziati); un nuovo delete lo flusha.
  let gcTimer: ReturnType<typeof setTimeout> | null = null
  let pending: DriveEntry[] = []
  function flushGc() {
    if (!gcTimer) return
    clearTimeout(gcTimer)
    gcTimer = null
    const stillRef = referencedChunkShas(get().manifest ?? emptyManifest())
    for (const e of pending) for (const c of e.chunks) if (!stillRef.has(c.sha256)) void deleteFileBlob(c.sha256)
    pending = []
    set({ undoable: null })
  }
  function scheduleChunkGc(entries: DriveEntry[]) {
    flushGc()
    pending = entries
    set({ undoable: entries })
    gcTimer = setTimeout(flushGc, UNDO_MS)
  }

  // Chunk di un upload INTERROTTO ma riprendibile. Non si cancellano subito: sono
  // ciò che permette al tentativo successivo di ripartire da dov'era. Ma la
  // chiave che li rende riusabili vive solo in memoria (vedi driveService), quindi
  // alla chiusura della pagina diventano irraggiungibili e vanno liberati.
  const resumeOrfani = new Set<string>()
  function flushResumeOrfani() {
    if (resumeOrfani.size === 0) return
    // Un chunk può essere nel frattempo entrato nel manifest (upload riuscito
    // dopo la ripresa): quello non è un orfano e cancellarlo romperebbe il file.
    const ref = referencedChunkShas(get().manifest ?? emptyManifest())
    for (const sha of resumeOrfani) if (!ref.has(sha)) void deleteFileBlob(sha)
    resumeOrfani.clear()
  }

  // Salvataggio centralizzato del manifest. Pubblica con `prev` = manifest corrente
  // (rete per il rollback autonomo), aggiorna lo stato e fa la GC del "bisnonno" (il
  // manifest di 2 generazioni fa, non più referenziato né da current né da prev).
  // putManifest VERIFICA il blob prima di puntarci (L1): se lancia, lo stato NON
  // cambia e il Drive resta sul manifest precedente valido → mai brick.
  async function commitManifest(
    next: DriveManifest,
    expectedOwner: string = useAuthStore.getState().publicKey,
  ): Promise<string> {
    if (!expectedOwner || useAuthStore.getState().publicKey !== expectedOwner) {
      throw new Error(t('drive.error.readOnly'))
    }
    const prevSha = get().manifestSha
    const grandparent = get().manifestPrevSha
    const prevRef = prevSha ? { sha256: prevSha, server: driveServer() } : undefined
    const sha = await putManifest(next, prevRef)
    if (useAuthStore.getState().publicKey !== expectedOwner) return sha
    set({ manifest: next, manifestSha: sha, manifestPrevSha: prevSha })
    if (grandparent && grandparent !== sha && grandparent !== prevSha) void deleteFileBlob(grandparent)
    return sha
  }

  // Indicizza i nuovi allegati chat in /allegati e applica la retention (scadenza).
  // Best-effort: se il salvataggio fallisce non blocca l'apertura del Drive. Salva
  // il manifest una sola volta, solo se qualcosa è cambiato.
  async function syncAttachments() {
    const ownerAtStart = useAuthStore.getState().publicKey
    const cur = get().manifest
    if (!ownerAtStart || !cur || get().loadError) return
    const retention = useSettingsStore.getState().attachmentRetentionDays
    let next = await indexChatAttachments(cur).catch(() => cur)
    if (useAuthStore.getState().publicKey !== ownerAtStart) return
    next = await purgeExpiredAttachments(next, retention).catch(() => next)
    if (useAuthStore.getState().publicKey !== ownerAtStart) return
    if (next === cur) return
    try {
      await commitManifest(next, ownerAtStart)
    } catch (e) {
      console.warn('[drive] sync allegati: salvataggio manifest fallito', e)
    }
  }

  return {
  manifest: null,
  manifestSha: null,
  manifestPrevSha: null,
  loaded: false,
  loading: false,
  folder: '/',
  progress: null,
  undoable: null,
  loadError: null,

  load: async () => {
    const ownerAtStart = useAuthStore.getState().publicKey
    set({ loading: true })
    const r = await loadManifest().catch((): ManifestLoad => ({ ok: false, reason: 'invalid' }))
    if (useAuthStore.getState().publicKey !== ownerAtStart) return
    if (r.ok) {
      set({ manifest: r.manifest, manifestSha: r.sha, manifestPrevSha: r.prevSha ?? null, loaded: true, loading: false, loadError: null })
      // L2 self-heal: il manifest corrente era illeggibile e siamo tornati al
      // precedente → rendilo il puntatore corrente (scarta il rotto).
      if (r.rolledBack) {
        await repointManifest({ sha256: r.sha, server: driveServer() }).catch(() => {})
        if (useAuthStore.getState().publicKey !== ownerAtStart) return
        set({ manifestPrevSha: null })
      }
      // Popola /allegati con i media delle chat ed elimina gli allegati scaduti.
      await syncAttachments()
    } else if (r.reason === 'invalid') {
      // L3: manifest illeggibile → prova l'auto-recovery (vecchie DB-key + escrow)
      // PRIMA di andare read-only. Copre il mismatch di chiave tra login diversi.
      const rec = await get().recoverDrive().catch(() => 'error' as const)
      if (useAuthStore.getState().publicKey !== ownerAtStart) return
      if (rec === 'recovered') {
        set({ loaded: true, loading: false, loadError: null })
        await syncAttachments()
      } else {
        set({ manifest: null, manifestSha: null, loaded: true, loading: false, loadError: 'invalid' })
      }
    } else if (r.reason === 'unreachable') {
      // Blob/relay non raggiungibili (spesso transitorio): sola lettura, non toccare.
      set({ manifest: null, manifestSha: null, loaded: true, loading: false, loadError: 'unreachable' })
    } else {
      // no-pointer / no-key: drive nuovo o vuoto (normale).
      set({ manifest: emptyManifest(), manifestSha: null, manifestPrevSha: null, loaded: true, loading: false, loadError: null })
      // Anche senza Drive preesistente, popola /allegati dai media delle chat
      // (best-effort: con no-key il putManifest fallisce e viene ignorato).
      await syncAttachments()
    }
  },

  setFolder: (folder) => set({ folder: normFolder(folder) }),

  // Persiste il manifest e ripulisce il vecchio blob manifest.
  uploadFiles: async (files) => {
    const ownerAtStart = useAuthStore.getState().publicKey
    const out: UploadResult = { uploaded: 0, quotaHit: false, tooLarge: [], failed: 0 }
    // Anti-clobber: se il manifest non si è caricato, non salvarne uno vuoto sopra.
    if (!ownerAtStart || get().loadError || !get().manifest) {
      out.error = t('drive.error.readOnly')
      return out
    }
    let manifest = get().manifest ?? emptyManifest()
    const folder = get().folder

    for (let i = 0; i < files.length; i++) {
      if (useAuthStore.getState().publicKey !== ownerAtStart) {
        out.error = t('drive.error.readOnly')
        break
      }
      const file = files[i]
      try {
        const d = await uploadFileBlob(file, (done, total, waitingSec) => {
          if (useAuthStore.getState().publicKey === ownerAtStart) {
            set({ progress: { name: file.name, done, total, index: i + 1, count: files.length, waitingSec } })
          }
        })
        if (useAuthStore.getState().publicKey !== ownerAtStart) {
          out.error = t('drive.error.readOnly')
          break
        }
        const entry: DriveEntry = {
          id: randomUUID(),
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
        // Chunk già caricati per QUESTO file e non referenziati altrove.
        const up = (e as { uploadedChunks?: string[] }).uploadedChunks
        const riprendibile = (e as { resumable?: boolean }).resumable === true
        if (up?.length) {
          if (riprendibile) {
            // Servono alla ripresa: si tengono, ma non per sempre (vedi sopra).
            for (const sha of up) resumeOrfani.add(sha)
          } else {
            const ref = referencedChunkShas(manifest)
            for (const sha of up) if (!ref.has(sha)) void deleteFileBlob(sha)
          }
        }
        const m = e instanceof Error ? e.message : ''
        if (m === 'file_too_large') {
          out.tooLarge.push(file.name)
        } else if (m.includes('402')) {
          out.quotaHit = true
          break // spazio esaurito: fermati e offri l'upgrade
        } else {
          out.failed++
          if (riprendibile) out.resumable = true
          if (!out.error) out.error = m || t('errors.unknown')
        }
      }
    }
    if (useAuthStore.getState().publicKey === ownerAtStart) set({ progress: null })

    if (out.uploaded > 0 && useAuthStore.getState().publicKey === ownerAtStart) {
      try {
        await commitManifest(manifest, ownerAtStart)
      } catch (e) {
        out.failed += out.uploaded
        out.uploaded = 0
        out.error = e instanceof Error ? e.message : t('drive.error.manifestSaveFailed')
      }
    }
    if (out.quotaHit && useAuthStore.getState().publicKey === ownerAtStart) {
      useUpgradeStore.getState().show(() => void get().uploadFiles(files))
    }
    return out
  },

  remove: async (entry) => {
    const cur = get().manifest ?? emptyManifest()
    const next = removeEntry(cur, entry.id)
    await commitManifest(next)
    // GC dei chunk differita (finestra di undo); parte solo se non referenziati.
    scheduleChunkGc([entry])
  },

  rename: async (entry, name) => {
    const next = renameEntry(get().manifest ?? emptyManifest(), entry.id, name)
    await commitManifest(next)
  },

  move: async (entry, folder) => {
    const next = moveEntry(get().manifest ?? emptyManifest(), entry.id, folder)
    await commitManifest(next)
  },

  share: async (entry) => {
    const server = driveServer()
    const { url, sha } = await createShareLink(entry, server)
    const next = addShare(get().manifest ?? emptyManifest(), {
      sha, entryId: entry.id, name: entry.name, server, createdAt: Math.floor(Date.now() / 1000),
    })
    await commitManifest(next)
    return url
  },

  // Condivide a un contatto: crea/registra il link e lo invia in un DM NIP-17
  // (testo + link). Riusa la stessa infrastruttura del link pubblico.
  shareToContact: async (entry, pubkey) => {
    const url = await get().share(entry)
    await sendShareDM(`📎 ${entry.name}\n${url}`, pubkey)
  },

  // Revoca best-effort: elimina il descriptor (blocca nuove aperture) e toglie la
  // condivisione dalla lista. Le copie già scaricate non sono richiamabili.
  revokeShare: async (sha) => {
    const cur = get().manifest ?? emptyManifest()
    const ref = cur.shares.find((s) => s.sha === sha)
    if (ref) await revokeShareBlob(ref.sha, ref.server)
    const next = removeShare(cur, sha)
    await commitManifest(next)
  },

  // Azioni bulk: applicano più operazioni al manifest e salvano UNA volta sola.
  removeMany: async (entries) => {
    if (entries.length === 0) return
    let next = get().manifest ?? emptyManifest()
    for (const e of entries) next = removeEntry(next, e.id)
    await commitManifest(next)
    scheduleChunkGc(entries)
  },

  moveMany: async (entries, folder) => {
    if (entries.length === 0) return
    let next = get().manifest ?? emptyManifest()
    for (const e of entries) next = moveEntry(next, e.id, folder)
    await commitManifest(next)
  },

  renameFolder: async (path, newName) => {
    // /allegati è una cartella speciale gestita dal sistema: non si rinomina.
    if (normFolder(path) === ATTACHMENTS_FOLDER) return
    const cur = get().manifest ?? emptyManifest()
    const next = renameFolderOp(cur, path, newName)
    if (next === cur) return
    await commitManifest(next)
    // Se siamo dentro la cartella rinominata (o una sua sotto), torna alla root.
    const from = normFolder(path)
    if (get().folder === from || get().folder.startsWith(from + '/')) set({ folder: '/' })
  },

  deleteFolder: async (path) => {
    // /allegati non si elimina come cartella (i singoli allegati sì, o scadono).
    if (normFolder(path) === ATTACHMENTS_FOLDER) return
    const cur = get().manifest ?? emptyManifest()
    const p = normFolder(path)
    await get().removeMany(folderEntries(cur, p))
    if (get().folder === p || get().folder.startsWith(p + '/')) set({ folder: '/' })
  },

  // Ripristina l'ultimo batch eliminato (i chunk non sono ancora stati GC'd).
  undoDelete: async () => {
    const u = get().undoable
    if (!u || u.length === 0) return
    if (gcTimer) { clearTimeout(gcTimer); gcTimer = null }
    pending = []
    set({ undoable: null })
    let next = get().manifest ?? emptyManifest()
    for (const e of u) next = addEntry(next, e)
    await commitManifest(next)
  },

  flushPendingGc: () => flushGc(),

  dropResumeChunks: () => {
    // Prima si dimenticano gli stati (la chiave muore con la pagina, quindi da
    // qui in poi nessun tentativo può riprenderli), poi si liberano i chunk.
    for (const sha of dropResumeStates()) resumeOrfani.add(sha)
    flushResumeOrfani()
  },

  resyncAttachments: () => syncAttachments(),

  reset: () => {
    if (gcTimer) {
      clearTimeout(gcTimer)
      gcTimer = null
    }
    pending = []
    resumeOrfani.clear()
    set({
      manifest: null,
      manifestSha: null,
      manifestPrevSha: null,
      loaded: false,
      loading: false,
      folder: '/',
      progress: null,
      undoable: null,
      loadError: null,
    })
  },

  recoverDrive: async () => {
    const { publicKey, loginMethod } = useAuthStore.getState()
    if (!publicKey) return 'error'
    try {
      // Prova le vecchie DB-key da localStorage E dall'escrow sui relay.
      const m = await recoverManifest(publicKey, loginMethod)
      if (!m) return 'no-key'
      if (useAuthStore.getState().publicKey !== publicKey) return 'error'
      // Ri-cifra e ri-pubblica con la DB-key ATTUALE (migrazione al login corrente).
      // Puntatore pulito, senza prev (il vecchio blob era illeggibile).
      const sha = await putManifest(m)
      if (useAuthStore.getState().publicKey !== publicKey) return 'error'
      set({ manifest: m, manifestSha: sha, manifestPrevSha: null, loadError: null })
      return 'recovered'
    } catch {
      return 'error'
    }
  },

  resetDrive: async () => {
    const { publicKey, loginMethod } = useAuthStore.getState()
    if (!publicKey) return
    // Recupera lo sha del vecchio manifest (illeggibile) per eliminarlo.
    let oldSha: string | null = null
    const ptr = await fetchDrivePointer(publicKey, loginMethod).catch(() => null)
    if (useAuthStore.getState().publicKey !== publicKey) return
    oldSha = ptr?.sha256 ?? null
    const empty = emptyManifest()
    const sha = await putManifest(empty)
    if (useAuthStore.getState().publicKey !== publicKey) return
    set({ manifest: empty, manifestSha: sha, manifestPrevSha: null, folder: '/', loadError: null })
    if (oldSha && oldSha !== sha) void deleteFileBlob(oldSha)
  },
  }
})

export { MAX_FILE_BYTES }
