type StatusCallback = (url: string, status: 'connecting' | 'connected' | 'error') => void

export class RelayMonitor {
  private sockets: Map<string, WebSocket> = new Map()
  private timers: Map<string, ReturnType<typeof setInterval>> = new Map()
  private onStatus: StatusCallback
  // S35: listener visibilitychange — riprobe immediate al ritorno in foreground
  private visibilityHandler: () => void

  constructor(onStatus: StatusCallback) {
    this.onStatus = onStatus
    this.visibilityHandler = () => {
      if (document.visibilityState === 'visible') {
        console.debug('[RelayMonitor] pagina tornata visibile — riprobe relay')
        for (const url of this.sockets.keys()) {
          const ws = this.sockets.get(url)
          if (!ws || ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
            this.connectOne(url)
          }
        }
      }
    }
    document.addEventListener('visibilitychange', this.visibilityHandler)
  }

  watch(relays: string[]) {
    // Rimuovi relay non più presenti
    for (const url of this.sockets.keys()) {
      if (!relays.includes(url)) this.stopOne(url)
    }
    // Aggiungi nuovi relay
    for (const url of relays) {
      if (!this.sockets.has(url)) this.probeOne(url)
    }
  }

  private probeOne(url: string) {
    this.connectOne(url)
    // Riprova ogni 30s se disconnesso
    const timer = setInterval(() => {
      const ws = this.sockets.get(url)
      if (!ws || ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
        this.connectOne(url)
      }
    }, 30_000)
    this.timers.set(url, timer)
  }

  private connectOne(url: string) {
    try {
      this.onStatus(url, 'connecting')
      const ws = new WebSocket(url)
      ws.onopen = () => this.onStatus(url, 'connected')
      ws.onerror = () => this.onStatus(url, 'error')
      ws.onclose = (e) => {
        // codice 1000 = chiusura pulita volontaria (stopAll), non un errore
        if (e.code !== 1000) this.onStatus(url, 'error')
      }
      this.sockets.set(url, ws)
    } catch {
      this.onStatus(url, 'error')
    }
  }

  private stopOne(url: string) {
    clearInterval(this.timers.get(url))
    this.timers.delete(url)
    this.sockets.get(url)?.close(1000)
    this.sockets.delete(url)
  }

  stopAll() {
    // S35: rimuovi il listener visibilitychange prima di chiudere tutto
    document.removeEventListener('visibilitychange', this.visibilityHandler)
    for (const url of [...this.sockets.keys()]) this.stopOne(url)
  }
}
