import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import { storeKeyBytes, zeroizeKeyBytes } from '../lib/crypto/keys'
import { flushDbKeyReady } from '../lib/crypto/dbKeyEvents'
import { openDbForIdentity, closeDb } from '../lib/db/database'
import { useAccountsStore } from './accountsStore'
import { restoreBunkerSession, disconnectBunker } from '../lib/nostr/remoteSigner'
import { revokeAllDecryptedMedia } from '../lib/media/mediaCrypto'
import { syncPushForActiveIdentity, deregisterPushFromGateway } from '../lib/push/pushClient'
import { cancelBackgroundProfileRetries } from '../lib/nostr/profile'
import { useSettingsStore } from './settingsStore'
import { useAtRestStore } from './atRestStore'
import { atRestRequestedFor, dropDeferredWrites } from '../lib/db/atRestPolicy'
import { clearIceCache } from '../lib/calls/iceServers'
import { t } from '../i18n'

export type LoginMethod = 'generated' | 'nsec' | 'nip07' | 'nip46'

export interface AuthState {
  publicKey: string
  loginMethod: LoginMethod
}

interface AuthStore extends AuthState {
  isAuthenticated: boolean
  needsPrivateKey: boolean
  hasKey: boolean
  setAuth: (state: AuthState & { privateKey?: string | null }) => Promise<void>
  restorePrivateKey: (privateKey: string) => Promise<void>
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

function openDbGuarded(pubkey: string): Promise<void> {
  return new Promise((resolve, reject) => {
    // `timer` e non `t`: nel modulo `t` è la funzione di traduzione, e una
    // variabile locale con lo stesso nome la oscurerebbe dentro questa funzione.
    const timer = setTimeout(
      () => reject(new Error(t('auth.error.dbOpenTimeout', { seconds: DB_OPEN_TIMEOUT_MS / 1000 }))),
      DB_OPEN_TIMEOUT_MS,
    )
    openDbForIdentity(pubkey).then(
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
        // Le credenziali TURN sono legate all'entitlement di UNA identità:
        // lasciarle in cache le regalerebbe alla successiva, che userebbe il
        // relay pagato da un altro account. Il commento in iceServers.ts diceva
        // "da chiamare al cambio identità" e nessuno lo faceva.
        clearIceCache()
        const pk = state.privateKey
        if (pk) await step(t('auth.error.keyNotSet'), () => storeKeyBytes(pk))
        // Attiva il DB partizionato dell'identità PRIMA di segnalare l'auth, così le
        // query di ChatLayout colpiscono già il DB giusto (e non quello precedente).
        await step('Archivio locale non aperto', () => openDbGuarded(state.publicKey))
        useAccountsStore.getState().upsertAccount({ pubkey: state.publicKey, loginMethod: state.loginMethod })
        set({
          publicKey: state.publicKey,
          loginMethod: state.loginMethod,
          isAuthenticated: true,
          needsPrivateKey: false,
          hasKey: !!state.privateKey,
        })
        // Ricarica gli store cifrati ORA che `publicKey` è quella nuova.
        // `storeKeyBytes` sopra ha già fatto un flush, ma lo ha fatto quando
        // publicKey era ancora la precedente: encryptedStorage namespacizza le
        // chiavi di storage per identità (#14), quindi quel primo giro rilegge
        // lo scope SBAGLIATO. Senza questo secondo flush, al cambio identità
        // blockStore resta con la lista di chi c'era prima, cioè `isBlocked`
        // risponde di no per tutti i bloccati della nuova (F-41). Per NIP-07 e
        // NIP-46 (nessuna privkey locale, quindi nessun storeKeyBytes) questo
        // è per giunta l'unico flush del login.
        flushDbKeyReady()
        // FL-06: la cifratura at-rest è RICHIESTA su questo dispositivo? Distingue
        // "chiave non ancora pronta" (si rinvia) da "opzione spenta" (il chiaro è
        // voluto). Senza, un login remoto senza cifratura rinvierebbe ogni
        // scrittura per sempre, perché la chiave non arriverà mai.
        useAtRestStore.getState().setRichiesta(
          atRestRequestedFor(state.loginMethod, useSettingsStore.getState().encryptAtRestRemote),
        )
        // Riallinea il push all'identità appena attivata. Senza, la sottoscrizione
        // restava legata alla PRIMA identità: le altre non ricevevano nulla, e
        // arrivavano invece notifiche generiche della prima mentre se ne usava
        // un'altra. No-op se il push non è mai stato attivato su questo browser.
        void syncPushForActiveIdentity(
          state.loginMethod,
          !useSettingsStore.getState().pushAllAccounts,
        )
      },

      restorePrivateKey: async (privateKey) => {
        await step(t('auth.error.keyNotSet'), () => storeKeyBytes(privateKey))
        const pk = get().publicKey
        if (pk) await step('Archivio locale non aperto', () => openDbGuarded(pk))
        set({ needsPrivateKey: false, hasKey: true })
      },

      logout: async () => {
        // FL-50: la registrazione push si toglie QUI, mentre la chiave
        // dell'identita' che esce e' ancora disponibile per firmare la DELETE.
        // Prima la pulizia del device condiviso era implicita: il server, alla
        // registrazione di una nuova identita', cancellava le righe di ALTRE
        // pubkey sullo stesso endpoint, su indicazione del richiedente. Ora il
        // server tocca solo la pubkey firmata, quindi la pulizia e' un'azione
        // esplicita del client. Resta la subscription del browser: la prossima
        // identita' la riusa, syncPushForActiveIdentity la riregistra al login.
        await deregisterPushFromGateway(get().loginMethod).catch(() => {})
        zeroizeKeyBytes().catch(() => {})
        // FL-06: le scritture in coda appartengono all'identità che se ne sta
        // andando. Flusharle dopo il login di un'altra scriverebbe i dati di A nel
        // database di B, cifrati con la chiave di B: si buttano.
        useAtRestStore.getState().setRichiesta(false)
        dropDeferredWrites()
        // Vedi setAuth: la cache TURN non deve sopravvivere all'identità che
        // l'ha ottenuta.
        clearIceCache()
        // Revoca i blob dei media decifrati in sessione: sono plaintext in memoria,
        // non devono sopravvivere al cambio identità.
        revokeAllDecryptedMedia()
        // Bozze messaggi (#15): plaintext in sessionStorage, svuotale al logout
        // così non restano leggibili su un tab riaperto/condiviso.
        for (const k of Object.keys(sessionStorage)) {
          if (k.startsWith('draft:')) sessionStorage.removeItem(k)
        }
        // Cancella i retry profilo schedulati: dopo il logout il loro effetto
        // (aggiornare il profileStore) non ha più senso, l'utente potrebbe
        // loggarsi con un'altra identità e il vecchio retry riempirebbe
        // silenziosamente lo store con dati di un altro account.
        cancelBackgroundProfileRetries()
        // Chiude e dimentica un'eventuale sessione NIP-46 (no-op se assente).
        disconnectBunker()
        set({
          publicKey: '',
          loginMethod: 'generated',
          isAuthenticated: false,
          needsPrivateKey: false,
          hasKey: false,
        })
        useAuthStore.persist.clearStorage()
        // Con il partizionamento NON si wipe: chiude soltanto il DB dell'identità,
        // i cui dati restano per il prossimo accesso (switch/rientro). Niente
        // re-sync forzato né rischio di perdere gruppi con kind:1059 scaduti.
        // L'account resta nel registry (accountsStore) per lo switch rapido.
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
          restoreBunkerSession()
        } else {
          state.needsPrivateKey = true
          state.hasKey = false
        }
      },
    }
  )
)
