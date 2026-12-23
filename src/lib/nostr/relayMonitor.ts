import { normalizeURL } from 'nostr-tools/utils'

type RelayStatus = 'connecting' | 'connected' | 'error'
type StatusCallback = (url: string, status: RelayStatus) => void
// Fornitore dello stato reale del pool (SimplePool.listConnectionStatus).
type StatusProvider = () => Map<string, boolean>

// Riflette lo stato di connessione REALE del SimplePool invece di aprire
// WebSocket-sonda separati. I probe duplicati causavano il contatore "0/5" o
// valori ballerini anche mentre i messaggi arrivavano regolarmente: la subscription
// persistente teneva i relay connessi nel pool, ma le sonde parallele fallivano o
// venivano chiuse in modo indipendente. Ora facciamo polling del pool.
//
// listConnectionStatus() è coarse (solo booleano connesso/non), quindi mappiamo:
// connesso → 'connected'; non connesso entro un periodo di grazia → 'connecting';
// oltre → 'error'. La grazia evita il flash rosso mentre la connessione si apre.
export class RelayMonitor {
  private onStatus: StatusCallback
  private getPoolStatus: StatusProvider
  private relays: string[] = []
  private pollTimer: ReturnType<typeof setInterval> | null = null
  // url → timestamp del primo tentativo non ancora andato a buon fine
  private pendingSince: Map<string, number> = new Map()
  private visibilityHandler: () => void

  private static readonly POLL_MS = 2_000
  private static readonly GRACE_MS = 8_000

  constructor(onStatus: StatusCallback, getPoolStatus: StatusProvider) {
    this.onStatus = onStatus
    this.getPoolStatus = getPoolStatus
    // Refresh immediato al ritorno in foreground (il pool può aver riaperto le connessioni).
    this.visibilityHandler = () => {
      if (document.visibilityState === 'visible') this.tick()
    }
    document.addEventListener('visibilitychange', this.visibilityHandler)
  }

  watch(relays: string[]) {
    this.relays = relays
    // Rimuovi i relay non più configurati
    for (const url of [...this.pendingSince.keys()]) {
      if (!relays.includes(url)) this.pendingSince.delete(url)
    }
    this.tick()
    if (!this.pollTimer) {
      this.pollTimer = setInterval(() => this.tick(), RelayMonitor.POLL_MS)
    }
  }

  private tick() {
    const status = this.getPoolStatus()
    const now = Date.now()
    for (const url of this.relays) {
      // Il pool indicizza i relay sotto normalizeURL() (aggiunge lo slash finale:
      // "wss://nos.lol" → "wss://nos.lol/"), quindi la ricerca va normalizzata o
      // il contatore resta a 0/N pur con i messaggi che passano. Lo stato però lo
      // riportiamo sotto l'URL originale, che è quello atteso dalla UI.
      if (status.get(normalizeURL(url)) === true) {
        this.pendingSince.delete(url)
        this.onStatus(url, 'connected')
        continue
      }
      let since = this.pendingSince.get(url)
      if (since === undefined) {
        since = now
        this.pendingSince.set(url, since)
      }
      this.onStatus(url, now - since > RelayMonitor.GRACE_MS ? 'error' : 'connecting')
    }
  }

  stopAll() {
    document.removeEventListener('visibilitychange', this.visibilityHandler)
    if (this.pollTimer) {
      clearInterval(this.pollTimer)
      this.pollTimer = null
    }
    this.pendingSince.clear()
    this.relays = []
  }
}
