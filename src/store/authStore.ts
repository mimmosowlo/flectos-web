import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import { flushDbKeyReady } from '../lib/crypto/dbKeyEvents'
import { useAccountsStore } from './accountsStore'
import { useSettingsStore } from './settingsStore'
import { useAtRestStore } from './atRestStore'
import { useDesktopLockStore } from './desktopLockStore'
import { atRestRequestedFor, dropDeferredWrites, setDeferredWriteOwner, flushDeferredWrites } from '../lib/db/atRestPolicy'
import { getDesktopBridge } from '../lib/desktop/bridge'
import { t } from '../i18n'

// I moduli pesanti della sessione autenticata (Dexie, nostr-tools, worker crypto,
// push, bunker, media, ICE) sono caricati dinamicamente solo dentro le azioni
// asincrone di login/ripristino/logout: così la landing pubblica (che legge solo
// `isAuthenticated`) non scarica ~80 KiB gzip di codice che non usa mai.
const loadDb = () => import('../lib/db/database')
const loadKeys = () => import('../lib/crypto/keys')
const loadIce = () => import('../lib/calls/iceServers')
const loadGroupOutbox = () => import('../lib/chat/ritrasmissioneGruppi')
const loadPush = () => import('../lib/push/pushClient')
const loadMedia = () => import('../lib/media/mediaCrypto')
const loadProfile = () => import('../lib/nostr/profile')
const loadRemoteSigner = () => import('../lib/nostr/remoteSigner')
const loadShare = () => import('./incomingShareStore')
const loadDriveStore = () => import('./driveStore')
const loadDriveDbKey = () => import('../lib/drive/driveDbKey')
const loadDriveService = () => import('../lib/drive/driveService')
const loadRingBudget = () => import('../lib/calls/ringBudget')

// Helper leggero locale: evita import statico di drafts.ts / database.ts dal
// chunk della landing (che legge solo `isAuthenticated`).
function clearSessionDraftKeys(): void {
  try {
    if (typeof sessionStorage === 'undefined') return
    for (const k of Object.keys(sessionStorage)) {
      if (k.startsWith('draft:')) sessionStorage.removeItem(k)
    }
  } catch {
    /* noop */
  }
}

export type LoginMethod = 'generated' | 'nsec' | 'nip07' | 'nip46'

export interface AuthState {
  publicKey: string
  loginMethod: LoginMethod
}

interface AuthStore extends AuthState {
  isAuthenticated: boolean
  needsPrivateKey: boolean
  hasKey: boolean
  /**
   * Apre la sessione. `privateKey` per chi ha l'hex in mano (nsec generata o
   * incollata); `keyInWorker` quando la chiave è GIÀ nel crypto worker — è il
   * caso dello sblocco con passkey (FL-07), dove il main thread non la vede mai.
   * I due campi sono alternativi: danno la stessa chiave al worker, il resto del
   * percorso è identico.
   */
  setAuth: (state: AuthState & { privateKey?: string | null; keyInWorker?: boolean }) => Promise<void>
  restorePrivateKey: (privateKey: string) => Promise<void>
  /** Come `restorePrivateKey`, ma per una chiave già nel worker (passkey, FL-07). */
  restoreKeyFromWorker: () => Promise<void>
  /** Zeroizza la chiave nel worker e revoca i media decifrati durante il lock Desktop (SEC-16). */
  suspendKeyForLock: () => Promise<void>
  logout: () => Promise<void>
}

// Un accesso attraversa due risorse che possono cedere per conto loro: il Worker
// crypto (che custodisce la privkey) e IndexedDB. Quando cedono, l'utente deve
// sapere QUALE, "non riesco ad accedere" lo manda a ricontrollare all'infinito
// una nsec che è giusta.
async function step<T>(what: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (e) {
    throw new Error(`${what}: ${e instanceof Error ? e.message : String(e)}`)
  }
}

// Apertura di IndexedDB con guardia sul tempo. Un upgrade di schema bloccato da
// un'altra connessione non produce un errore: la open resta appesa e basta, e su
// WebKit succede più che altrove. Senza guardia il login non fallisce, non
// finisce, che dall'esterno è indistinguibile dal non aver premuto il pulsante.
const DB_OPEN_TIMEOUT_MS = 15_000

function openDbGuarded(pubkey: string, activate?: () => void): Promise<void> {
  return new Promise((resolve, reject) => {
    let cancelled = false
    // `timer` e non `t`: nel modulo `t` è la funzione di traduzione, e una
    // variabile locale con lo stesso nome la oscurerebbe dentro questa funzione.
    const timer = setTimeout(
      () => { cancelled = true; reject(new Error(t('auth.error.dbOpenTimeout', { seconds: DB_OPEN_TIMEOUT_MS / 1000 }))) },
      DB_OPEN_TIMEOUT_MS,
    )
    loadDb()
      .then(({ openDbForIdentity }) => openDbForIdentity(pubkey, activate, () => !cancelled))
      .then(
        () => { clearTimeout(timer); resolve() },
        (e) => { clearTimeout(timer); reject(e) },
      )
  })
}

export const useAuthStore = create<AuthStore>()(
  persist(
    (set, get) => ({
      publicKey: '',
      loginMethod: 'generated',
      isAuthenticated: false,
      needsPrivateKey: false,
      hasKey: false,

      setAuth: async (state) => {
        const prevPubkey = get().publicKey
        const [{ clearIceCache }, { svuotaCodaGruppi }, { storeKeyBytes, adoptStoredKey, zeroizeKeyBytes }] =
          await Promise.all([loadIce(), loadGroupOutbox(), loadKeys()])
        // Le credenziali TURN sono legate all'entitlement di UNA identità:
        // lasciarle in cache le regalerebbe alla successiva, che userebbe il
        // relay pagato da un altro account. Il commento in iceServers.ts diceva
        // "da chiamare al cambio identità" e nessuno lo faceva.
        clearIceCache()
        svuotaCodaGruppi()
        clearSessionDraftKeys()
        await Promise.all([
          loadDriveStore().then(({ useDriveStore }) => useDriveStore.getState().reset()).catch(() => {}),
          loadDriveDbKey().then(({ clearDriveDbKey }) => clearDriveDbKey()).catch(() => {}),
          loadDriveService().then(({ clearUploadResumeCache }) => clearUploadResumeCache()).catch(() => {}),
          loadMedia().then(({ revokeAllDecryptedMedia }) => revokeAllDecryptedMedia()).catch(() => {}),
          loadProfile().then(({ cancelBackgroundProfileRetries }) => cancelBackgroundProfileRetries()).catch(() => {}),
          // PRIV-04 fix: preserve pending OS Share Target record on fresh login (prevPubkey === '').
          ...(prevPubkey && prevPubkey !== state.publicKey
            ? [loadShare().then(({ useIncomingShareStore }) => useIncomingShareStore.getState().clearAll()).catch(() => {})]
            : []),
          loadRingBudget().then(({ azzeraTutto }) => azzeraTutto()).catch(() => {}),
          ...(state.loginMethod !== 'nip46'
            ? [loadRemoteSigner().then(({ disconnectBunker }) => disconnectBunker()).catch(() => {})]
            : []),
        ])
        const pk = state.privateKey
        if (pk) {
          await step(t('auth.error.keyNotSet'), () => storeKeyBytes(pk, state.publicKey, false))
          const desktop = getDesktopBridge()
          if (desktop) void desktop.keychain.saveKey(state.publicKey, pk).catch(() => {})
        }
        // FL-07: sblocco con passkey. La chiave è già nel worker (l'ha decifrata
        // e custodita lui): qui non c'è un hex da consegnare, ma il resto del
        // percorso — DB-key at-rest, flush delle scritture rinviate — è lo stesso.
        else if (state.keyInWorker) await step(t('auth.error.keyNotSet'), () => adoptStoredKey(state.publicKey, false))
        // Login remoto (estensione o bunker) dopo uno con la chiave in locale: la
        // chiave dell'identità di prima restava nel worker crittografico fino al
        // ricaricamento della pagina (audit 2026-12-05, W-SEC-5).
        else await zeroizeKeyBytes().catch((e) => console.warn('[setAuth] zeroizzazione della chiave precedente fallita:', e))
        // Attiva il DB partizionato dell'identità PRIMA di segnalare l'auth, così le
        // query di ChatLayout colpiscono già il DB giusto (e non quello precedente).
        await step('Archivio locale non aperto', () => openDbGuarded(state.publicKey, () => {
          useAccountsStore.getState().upsertAccount({ pubkey: state.publicKey, loginMethod: state.loginMethod })
          set({
            publicKey: state.publicKey,
            loginMethod: state.loginMethod,
            isAuthenticated: true,
            needsPrivateKey: false,
            hasKey: !!state.privateKey || !!state.keyInWorker,
          })
          // Activate identity and policy before rehydrating or draining its queue.
          setDeferredWriteOwner(state.publicKey)
          useAtRestStore.getState().setPlaintextOptIn(false)
          // FL-06: la cifratura at-rest è RICHIESTA su questo dispositivo? Distingue
          // "chiave non ancora pronta" (si rinvia) da "opzione spenta" (il chiaro è
          // voluto). Senza, un login remoto senza cifratura rinvierebbe ogni
          // scrittura per sempre, perché la chiave non arriverà mai.
          useAtRestStore.getState().setRichiesta(
            atRestRequestedFor(state.loginMethod, useSettingsStore.getState().encryptAtRestRemote),
          )
        }))
        flushDbKeyReady()
        void flushDeferredWrites()
        // Riallinea il push all'identità appena attivata. Senza, la sottoscrizione
        // restava legata alla PRIMA identità: le altre non ricevevano nulla, e
        // arrivavano invece notifiche generiche della prima mentre se ne usava
        // un'altra. No-op se il push non è mai stato attivato su questo browser.
        void loadPush().then(({ syncPushForActiveIdentity }) =>
          syncPushForActiveIdentity(
            state.loginMethod,
            !useSettingsStore.getState().pushAllAccounts,
          ),
        )
      },

      restorePrivateKey: async (privateKey) => {
        const pk = get().publicKey
        const { storeKeyBytes, zeroizeKeyBytes } = await loadKeys()
        if (useDesktopLockStore.getState().phase === 'locked') {
          await zeroizeKeyBytes().catch(() => {})
          return
        }
        await step(t('auth.error.keyNotSet'), () => storeKeyBytes(privateKey, pk, false))
        if (useDesktopLockStore.getState().phase === 'locked') {
          await zeroizeKeyBytes().catch(() => {})
          return
        }
        if (get().publicKey !== pk) return
        const desktop = getDesktopBridge()
        if (desktop && pk) void desktop.keychain.saveKey(pk, privateKey).catch(() => {})
        if (pk) await step('Archivio locale non aperto', () => openDbGuarded(pk))
        if (useDesktopLockStore.getState().phase === 'locked') {
          await zeroizeKeyBytes().catch(() => {})
          return
        }
        if (get().publicKey !== pk) return
        set({ needsPrivateKey: false, hasKey: true })
        setDeferredWriteOwner(pk)
        useAtRestStore.getState().setRichiesta(true)
        flushDbKeyReady()
        void flushDeferredWrites()
      },

      suspendKeyForLock: async () => {
        const [{ zeroizeKeyBytes }, { revokeAllDecryptedMedia }] = await Promise.all([
          loadKeys(),
          loadMedia(),
        ])
        revokeAllDecryptedMedia()
        await zeroizeKeyBytes().catch((e) => {
          console.warn('[suspendKeyForLock] zeroizzazione della chiave fallita:', e)
        })
        const { isAuthenticated, loginMethod } = get()
        if (isAuthenticated && (loginMethod === 'generated' || loginMethod === 'nsec')) {
          set({ needsPrivateKey: true, hasKey: false })
        }
      },

      // FL-07: la chiave è nel worker (sblocco passkey), non serve l'hex. Il resto
      // è identico a `restorePrivateKey`: DB-key at-rest, DB dell'identità, stato.
      restoreKeyFromWorker: async () => {
        const pk = get().publicKey
        const { adoptStoredKey } = await loadKeys()
        await step(t('auth.error.keyNotSet'), () => adoptStoredKey(pk, false))
        if (get().publicKey !== pk) return
        if (pk) await step('Archivio locale non aperto', () => openDbGuarded(pk))
        if (get().publicKey !== pk) return
        set({ needsPrivateKey: false, hasKey: true })
        setDeferredWriteOwner(pk)
        useAtRestStore.getState().setRichiesta(true)
        flushDbKeyReady()
        void flushDeferredWrites()
      },

      logout: async () => {
        const [
          { deregisterPushFromGateway },
          { zeroizeKeyBytes },
          { clearIceCache },
          { svuotaCodaGruppi },
          { revokeAllDecryptedMedia },
          { cancelBackgroundProfileRetries },
          { disconnectBunker },
          { closeDb, clearAllDrafts },
        ] = await Promise.all([
          loadPush(),
          loadKeys(),
          loadIce(),
          loadGroupOutbox(),
          loadMedia(),
          loadProfile(),
          loadRemoteSigner(),
          loadDb(),
        ])
        // FL-50: la registrazione push si toglie QUI, mentre la chiave
        // dell'identita' che esce e' ancora disponibile per firmare la DELETE.
        // Prima la pulizia del device condiviso era implicita: il server, alla
        // registrazione di una nuova identita', cancellava le righe di ALTRE
        // pubkey sullo stesso endpoint, su indicazione del richiedente. Ora il
        // server tocca solo la pubkey firmata, quindi la pulizia e' un'azione
        // esplicita del client. Resta la subscription del browser: la prossima
        // identita' la riusa, syncPushForActiveIdentity la riregistra al login.
        await deregisterPushFromGateway(get().loginMethod).catch(() => {})

        // FL-06: le scritture in coda appartengono all'identità che se ne sta
        // andando. Flusharle dopo il login di un'altra scriverebbe i dati di A nel
        // database di B, cifrati con la chiave di B: si buttano.
        //
        // L'ORDINE conta e non è ovvio: `setRichiesta(false)` fa partire un flush in
        // coda (perché da quel momento la cifratura non è più richiesta e quelle
        // scritture potrebbero essere fatte in chiaro, che è il comportamento voluto
        // in un login senza cifratura). Al logout quel flush NON deve trovare nulla,
        // quindi la coda si svuota PRIMA. Oggi il flush passa da un `import()`
        // dinamico e quindi non può precedere queste righe, ma dipendere da quel
        // dettaglio di scheduling sarebbe una scommessa: qui l'ordine è esplicito.
        dropDeferredWrites()
        useAtRestStore.getState().setPlaintextOptIn(false)
        useAtRestStore.getState().setRichiesta(false)

        // FL-30 (audit 2026-09-21): la zeroizzazione va ATTESA. Prima era
        // `zeroizeKeyBytes().catch(() => {})` senza await: il logout proseguiva
        // mentre la chiave era ancora nello slot del worker e `_dbKey` ancora
        // valorizzata, quindi per una finestra (breve, ma reale) l'identità che
        // stava uscendo restava in memoria e gli store cifrati ancora idratati.
        // Su un cambio identità veloce — o su un logout seguito subito da un
        // login — quella finestra è esattamente il momento in cui i due account
        // si sovrappongono.
        await zeroizeKeyBytes().catch((e) => {
          // Non si blocca l'uscita, ma il fallimento non si nasconde: una chiave
          // non azzerata è una condizione che deve restare osservabile.
          console.warn('[logout] zeroizzazione della chiave fallita:', e)
        })
        // Vedi setAuth: la cache TURN non deve sopravvivere all'identità che
        // l'ha ottenuta.
        clearIceCache()
        // Eventi di gruppo già firmati e non ancora partiti: sono dell'identità
        // che esce, la successiva non deve ripubblicarli.
        svuotaCodaGruppi()
        // Revoca i blob dei media decifrati in sessione: sono plaintext in memoria,
        // non devono sopravvivere al cambio identità.
        revokeAllDecryptedMedia()
        await loadShare()
          .then(({ useIncomingShareStore }) => useIncomingShareStore.getState().clearAll())
          .catch(() => {})
        // Bozze messaggi (#15): plaintext in sessionStorage, svuotale al logout
        // così non restano leggibili su un tab riaperto/condiviso.
        clearSessionDraftKeys()
        // Cancella i retry profilo schedulati: dopo il logout il loro effetto
        // (aggiornare il profileStore) non ha più senso, l'utente potrebbe
        // loggarsi con un'altra identità e il vecchio retry riempirebbe
        // silenziosamente lo store con dati di un altro account.
        cancelBackgroundProfileRetries()
        // Chiude e dimentica un'eventuale sessione NIP-46 (no-op se assente).
        disconnectBunker()
        await Promise.all([
          loadDriveStore().then(({ useDriveStore }) => useDriveStore.getState().reset()).catch(() => {}),
          loadDriveDbKey().then(({ clearDriveDbKey }) => clearDriveDbKey()).catch(() => {}),
          loadDriveService().then(({ clearUploadResumeCache }) => clearUploadResumeCache()).catch(() => {}),
          loadRingBudget().then(({ azzeraTutto }) => azzeraTutto()).catch(() => {}),
        ])
        set({
          publicKey: '',
          loginMethod: 'generated',
          isAuthenticated: false,
          needsPrivateKey: false,
          hasKey: false,
        })
        setDeferredWriteOwner('')
        // Clear per-identity metadata snapshots after the active owner is gone.
        flushDbKeyReady()
        useAuthStore.persist.clearStorage()
        // Con il partizionamento NON si wipe: chiude soltanto il DB dell'identità,
        // i cui dati restano per il prossimo accesso (switch/rientro). Niente
        // re-sync forzato né rischio di perdere gruppi con kind:1059 scaduti.
        // L'account resta nel registry (accountsStore) per lo switch rapido.
        await clearAllDrafts?.().catch(() => {})
        await closeDb().catch(() => {})
      },
    }),
    {
      name: 'nostr-auth',
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({
        publicKey: state.publicKey,
        loginMethod: state.loginMethod,
        // privateKey ESCLUSA intenzionalmente, hasKey non persiste (viene ricaricato al login)
      }),
      onRehydrateStorage: () => (state) => {
        if (!state || !state.publicKey) return
        state.isAuthenticated = true
        setDeferredWriteOwner(state.publicKey)
        useAtRestStore.getState().setRichiesta(atRestRequestedFor(state.loginMethod, useSettingsStore.getState().encryptAtRestRemote))
        // Assicura che l'identità attiva compaia nello switcher anche per gli utenti
        // esistenti (che non sono ancora passati da setAuth su questo device).
        useAccountsStore.getState().upsertAccount({ pubkey: state.publicKey, loginMethod: state.loginMethod })
        if (state.loginMethod === 'nip07') {
          state.hasKey = false // NIP-07 non ha una key locale
        } else if (state.loginMethod === 'nip46') {
          state.hasKey = false // chiave nel signer remoto
          // Riconnette il bunker dalla sessione persistita. Se manca (storage
          // ripulita), il signer non sarà disponibile e i metodi falliranno con
          // "Sessione NIP-46 non attiva" → l'utente riaccede.
          void loadRemoteSigner().then(({ restoreBunkerSession }) => restoreBunkerSession())
        } else {
          state.needsPrivateKey = true
          state.hasKey = false
        }
      },
    }
  )
)
