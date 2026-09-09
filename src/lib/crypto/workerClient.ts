import type { Event, EventTemplate } from 'nostr-tools'
import { bytesToHex } from '@noble/hashes/utils.js'

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void }

class CryptoWorkerClient {
  private worker: Worker
  private pending = new Map<string, Pending>()
  private counter = 0
  // Un Worker che non si carica emette `error` una volta sola, e in genere PRIMA
  // che qualcuno gli parli: senza ricordarlo, ogni messaggio successivo entra in
  // `pending` e non ne esce più. La promise non fallisce, resta appesa — che per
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
      if (type === 'ERROR') p.reject(new Error(error ?? 'CryptoWorker error'))
      else p.resolve(result)
    }
    this.worker.onerror = (e) => {
      const msg = e.message || 'CryptoWorker non caricato (ricarica la pagina)'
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
  wrapPrivkey(aesKey: CryptoKey): Promise<{ iv: ArrayBuffer; ct: ArrayBuffer }> {
    return this.send<{ iv: ArrayBuffer; ct: ArrayBuffer }>('WRAP_PRIVKEY', { aesKey })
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

  // Gli stessi 32 byte HKDF di deriveDbKey, come hex. Serve alla convergenza del
  // Drive (seed dell'escrow NIP-78 col valore HKDF per i login locali): ogni login
  // deve poter pubblicare la DB-key cifrata-verso-sé, e per farlo serve il valore.
  // Solo login locali (privkey nel worker); per i remoti lancia.
  async getDbKeyHex(): Promise<string> {
    const raw = await this.send<ArrayBuffer>('DERIVE_DB_KEY')
    return bytesToHex(new Uint8Array(raw))
  }

  zeroize(): Promise<void> {
    return this.send('ZEROIZE')
  }

  terminate(): void {
    this.worker.terminate()
  }
}

// Singleton — il Worker è condiviso per tutta l'app
let _instance: CryptoWorkerClient | null = null

export function getCryptoWorker(): CryptoWorkerClient {
  if (!_instance) _instance = new CryptoWorkerClient()
  return _instance
}
