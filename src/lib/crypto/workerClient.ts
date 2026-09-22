import type { Event, EventTemplate } from 'nostr-tools'
import { t, type TranslationKey } from '../../i18n'

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void }

/**
 * I codici che il worker usa al posto delle frasi, e la loro traduzione.
 *
 * Il confine è questo: il worker manda un identificatore stabile, il main thread
 * lo traduce. Così un errore del worker arriva all'utente nella SUA lingua,
 * senza che il worker debba conoscere React né la lingua corrente.
 */
const MESSAGGI_WORKER: Record<string, TranslationKey> = {
  CRYPTO_NO_KEY: 'crypto.noKeyInMemory',
  // FL-07: i due modi in cui lo sblocco della passkey può fallire, con la frase
  // che il chiamante già usava come ripiego. Prima arrivavano come DOMException
  // grezze ("OperationError: …"): in inglese, e senza dire cosa fare.
  CRYPTO_UNWRAP_FAILED: 'auth.biometric.failed',
  CRYPTO_KEY_MISMATCH: 'auth.error.keyInconsistent',
}

/**
 * Traduce il messaggio grezzo del worker.
 *
 * Il worker manda `String(err)`, quindi per un `new Error('CRYPTO_NO_KEY')`
 * arriva `"Error: CRYPTO_NO_KEY"`: il prefisso si toglie prima di cercare il
 * codice. Un messaggio non riconosciuto passa invariato — è codice, e nasconderlo
 * dietro una frase generica renderebbe il difetto impossibile da diagnosticare.
 */
function messaggioWorker(grezzo: string | undefined): string {
  const testo = grezzo ?? ''
  const codice = testo.replace(/^Error:\s*/, '')
  const chiave = MESSAGGI_WORKER[codice]
  return chiave ? t(chiave) : testo || 'CryptoWorker error'
}

class CryptoWorkerClient {
  private worker: Worker
  private pending = new Map<string, Pending>()
  private counter = 0
  // Un Worker che non si carica emette `error` una volta sola, e in genere PRIMA
  // che qualcuno gli parli: senza ricordarlo, ogni messaggio successivo entra in
  // `pending` e non ne esce più. La promise non fallisce, resta appesa, che per
  // chi guarda lo schermo è indistinguibile dall'aver premuto un pulsante morto.
  // È il modo in cui un chunk andato perso (HTML in cache che punta a un hash
  // morto) diventava un accesso che non finiva mai.
  private dead: string | null = null

  constructor() {
    this.worker = new Worker(
      new URL('../../workers/cryptoWorker.ts', import.meta.url),
      { type: 'module' }
    )
    this.worker.onmessage = (e: MessageEvent) => {
      const { id, type, result, error } = e.data as {
        id: string; type: string; result?: unknown; error?: string
      }
      const p = this.pending.get(id)
      if (!p) return
      this.pending.delete(id)
      if (type === 'ERROR') p.reject(new Error(messaggioWorker(error)))
      else p.resolve(result)
    }
    this.worker.onerror = (e) => {
      const msg = e.message || t('errors.workerNotLoaded')
      this.dead = msg
      for (const p of this.pending.values()) p.reject(new Error(msg))
      this.pending.clear()
    }
  }

  private send<T>(type: string, payload: Record<string, unknown> = {}): Promise<T> {
    if (this.dead) return Promise.reject(new Error(this.dead))
    return new Promise<T>((resolve, reject) => {
      const id = String(++this.counter)
      this.pending.set(id, {
        resolve: resolve as (v: unknown) => void,
        reject,
      })
      this.worker.postMessage({ id, type, ...payload })
    })
  }

  storeKey(keyHex: string): Promise<void> {
    return this.send('STORE_KEY', { keyHex })
  }

  getPubkey(): Promise<string> {
    return this.send<string>('GET_PUBKEY')
  }

  // Cifra la privkey (in-worker) con una AES key derivata dal PRF passkey.
  // Ritorna solo il ciphertext: la master key non lascia il worker (fix #9).
  /**
   * Cifra la privkey (che vive nel worker) con la chiave derivata dal PRF della
   * passkey. FL-07: il PRF, non una chiave già pronta — così il worker non può
   * essere usato come oracolo di esfiltrazione da uno script senza la passkey.
   */
  wrapPrivkeyWithPrf(
    prfOutput: ArrayBuffer,
    kdfSalt?: Uint8Array,
  ): Promise<{ iv: ArrayBuffer; ct: ArrayBuffer }> {
    return this.send('WRAP_PRIVKEY_PRF', { prfOutput, kdfSalt })
  }

  /**
   * Sblocca la privkey dal blob della passkey DENTRO il worker (FL-07).
   *
   * Entra il segreto PRF, escono la pubkey confermata e nient'altro: la chiave
   * resta nel worker. Prima questo lavoro lo faceva il main thread, che poi
   * consegnava l'hex con `storeKey`: su ogni sblocco biometrico la nsec passava
   * da JS in chiaro.
   *
   * `expectedPubkey` fa parte del contratto: la coerenza fra chiave decifrata e
   * identità attesa si verifica PRIMA che la chiave sia usata per firmare
   * qualsiasi cosa. Il percorso che la nsec deve davvero MOSTRARLA (rivelazione
   * su richiesta dell'utente) usa un'altra strada, in `lib/auth/passkey.ts`.
   */
  unwrapPrivkeyWithPrf(
    prfOutput: ArrayBuffer,
    iv: Uint8Array,
    ct: Uint8Array,
    expectedPubkey: string,
    kdfSalt?: Uint8Array,
  ): Promise<{ pubkey: string }> {
    return this.send('UNWRAP_PRIVKEY_PRF', { prfOutput, iv, ct, expectedPubkey, kdfSalt })
  }

  signEvent(event: EventTemplate): Promise<Event> {
    return this.send<Event>('SIGN_EVENT', { event })
  }

  nip44Encrypt(content: string, recipientPubkey: string): Promise<string> {
    return this.send<string>('NIP44_ENCRYPT', { content, recipientPubkey })
  }

  nip44Decrypt(ciphertext: string, senderPubkey: string): Promise<string> {
    return this.send<string>('NIP44_DECRYPT', { ciphertext, senderPubkey })
  }

  async deriveDbKey(): Promise<CryptoKey> {
    const raw = await this.send<ArrayBuffer>('DERIVE_DB_KEY')
    return crypto.subtle.importKey(
      'raw', raw, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']
    )
  }

  // Gli stessi 32 byte HKDF di deriveDbKey, come hex, NON esistono più come API
  // (FL-07). Servivano alla convergenza del Drive, che per pubblicare l'escrow
  // NIP-78 aveva bisogno del valore grezzo: ora quel ciphertext lo costruisce il
  // worker (`dbKeyEscrowCiphertext`) e il valore della chiave non attraversa il
  // confine. Se un domani servisse di nuovo l'hex qui, la domanda giusta non è
  // "come lo esporto" ma "perché il main thread non può farlo fare al worker".
  //
  // `deriveDbKey()` invece resta: la chiave del Drive serve al main thread per
  // cifrare manifest e chunk, che vivono lì.
  /**
   * L'escrow NIP-78 della DB-key (la chiave in hex, NIP-44 verso sé), costruito
   * DENTRO il worker.
   *
   * Vale per i login locali (la privkey è nel worker); per i remoti il chiamante
   * ripiega sul signer, che è l'unico che ha la chiave.
   */
  dbKeyEscrowCiphertext(selfPubkey: string): Promise<string> {
    return this.send<string>('DB_KEY_ESCROW_CT', { selfPubkey })
  }

  zeroize(): Promise<void> {
    return this.send('ZEROIZE')
  }

  terminate(): void {
    this.worker.terminate()
  }
}

// Singleton, il Worker è condiviso per tutta l'app
let _instance: CryptoWorkerClient | null = null

export function getCryptoWorker(): CryptoWorkerClient {
  if (!_instance) _instance = new CryptoWorkerClient()
  return _instance
}
