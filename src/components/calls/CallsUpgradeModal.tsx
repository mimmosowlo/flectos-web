import { useEffect, useState } from 'react'
import { copyText } from '../../lib/clipboard'
import QRCode from 'qrcode'
import { Modal } from '../ui/Modal'
import { Icon } from '../ui/Icon'
import { useAuthStore } from '../../store/authStore'
import { clearIceCache } from '../../lib/calls/iceServers'
import {
  fetchCatalog,
  reserveEntitlement,
  renewEntitlement,
  getEntitlementStatus,
  type TierCatalogEntry,
  type ReserveEntitlementResult,
} from '../../lib/nostr/entitlementClient'

// Acquisto del servizio `calls`: sblocca il TURN di Flectos. Tier fissi a tempo
// dal registry (1 giorno / 1 settimana / 1 mese / 1 anno). Stesso flusso di
// InboxUpgradeModal: reserve/renew → invoice QR → polling dello stato.

const DAY = 86400

function fmtSats(n: number): string {
  return `${n.toLocaleString('it-IT')} sat`
}

function periodLabel(id: string): string {
  switch (id) {
    case '1d': return '1 giorno'
    case '1w': return '1 settimana'
    case '1m': return '1 mese'
    case '1y': return '1 anno'
    default: return id
  }
}

/**
 * Prezzo al giorno. Con questo listino gli scarti fra i periodi sono sottili
 * (settimana −5%, mese −9%, anno −25% sulla tariffa giornaliera): senza il dato
 * per giorno l'utente non ha modo di capire quale tier gli conviene.
 */
function perDay(t: TierCatalogEntry): string | null {
  if (!t.durationSec) return null
  const days = Math.max(1, Math.round(t.durationSec / DAY))
  if (days === 1) return null
  return `${Math.round(t.priceSat / days).toLocaleString('it-IT')} sat/giorno`
}

export function CallsUpgradeModal({ onClose, onActivated }: { onClose: () => void; onActivated?: () => void }) {
  const { loginMethod } = useAuthStore()
  const [tiers, setTiers] = useState<TierCatalogEntry[] | null>(null)
  const [loadErr, setLoadErr] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [flow, setFlow] = useState<{ res: ReserveEntitlementResult; tier: string } | null>(null)
  const [qr, setQr] = useState<string | null>(null)
  const [activated, setActivated] = useState(false)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    fetchCatalog('calls')
      .then(({ tiers }) => (tiers.length ? setTiers(tiers) : setLoadErr(true)))
      .catch(() => setLoadErr(true))
  }, [])

  const bolt11 = flow?.res.payment?.bolt11 ?? null

  useEffect(() => {
    if (!flow || !bolt11 || activated) return
    QRCode.toDataURL(bolt11.toUpperCase(), { margin: 1, width: 240 }).then(setQr).catch(() => setQr(null))
    let stop = false
    const poll = async () => {
      try {
        const s = await getEntitlementStatus({ service: 'calls', loginMethod })
        if (!stop && s.active && s.tier === flow.tier) {
          setActivated(true)
          // Le credenziali in cache sono quelle di prima dell'acquisto (solo
          // STUN): senza questo, il TURN resterebbe spento fino alla scadenza
          // della cache anche a pagamento avvenuto.
          clearIceCache()
          onActivated?.()
        }
      } catch {
        /* riprova */
      }
    }
    const id = setInterval(poll, 3000)
    poll()
    return () => { stop = true; clearInterval(id) }
  }, [flow, bolt11, activated, loginMethod, onActivated])

  async function buy(tier: string) {
    setBusy(true)
    setError(null)
    try {
      let res: ReserveEntitlementResult
      try {
        res = await reserveEntitlement({ service: 'calls', tier, loginMethod })
      } catch (e) {
        if ((e as { status?: number }).status === 409) {
          res = await renewEntitlement({ service: 'calls', tier, loginMethod }) // già attivo → rinnovo
        } else {
          throw e
        }
      }
      if (res.payment?.bolt11) setFlow({ res, tier })
      else if (res.payment) setError('Lightning non configurato su questo ambiente (risposta stub).')
      else if (res.status === 'active') { setActivated(true); clearIceCache(); onActivated?.() }
      else setError('Pagamento non disponibile al momento. Riprova tra poco.')
    } catch {
      setError('Operazione non riuscita. Riprova tra poco.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal onClose={onClose} title="Attiva le chiamate" maxWidth="max-w-md">
      <div className="p-5 space-y-4">
        {activated ? (
          <div className="text-center space-y-3 py-4">
            <div className="w-14 h-14 rounded-full bg-green-100 dark:bg-green-900/30 flex items-center justify-center mx-auto text-green-600 dark:text-green-400">
              <Icon name="check" className="w-7 h-7" />
            </div>
            <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Chiamate attive!</h2>
            <p className="text-sm text-gray-500 dark:text-gray-400">
              Ora puoi anche instradare le chiamate via relay e non rivelare il tuo indirizzo IP.
            </p>
            <button onClick={onClose} className="w-full py-2.5 rounded-xl bg-gradient-to-br from-primary-light to-purple-500 text-white dark:text-amoled-bg text-sm font-medium">Fatto</button>
          </div>
        ) : flow && bolt11 ? (
          <div className="space-y-3">
            <p className="text-sm text-gray-500 dark:text-gray-400 text-center">
              Paga questa invoice Lightning{flow.res.payment?.amount_sat ? ` (${fmtSats(flow.res.payment.amount_sat)})` : ''} per attivare le chiamate.
            </p>
            {qr && (
              <a href={`lightning:${bolt11}`} aria-label="Apri nel wallet Lightning" className="block w-fit mx-auto rounded-lg">
                <img src={qr} alt="QR invoice Lightning" className="w-56 h-56 rounded-lg bg-white p-2" />
              </a>
            )}
            <button
              onClick={async () => { if (await copyText(bolt11)) { setCopied(true); setTimeout(() => setCopied(false), 2000) } }}
              className={`w-full py-2 rounded-xl text-xs font-mono break-all transition-colors ${copied ? 'bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-300' : 'bg-gray-100 dark:bg-amoled-elevated text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-amoled-muted'}`}
            >
              {copied ? <span className="font-sans font-medium inline-flex items-center gap-1.5"><Icon name="check" className="w-4 h-4" /> Invoice copiata</span> : <>{bolt11.slice(0, 28)}… (copia)</>}
            </button>
            <div className="flex items-center justify-center gap-2 text-sm text-gray-500 dark:text-gray-400">
              <div className="w-4 h-4 border-2 border-purple-600 border-t-transparent rounded-full animate-spin" aria-hidden />
              <span>In attesa del pagamento…</span>
            </div>
          </div>
        ) : loadErr ? (
          <p className="text-sm text-gray-500 dark:text-gray-400">Attivazione non disponibile al momento.</p>
        ) : !tiers ? (
          <div className="flex justify-center py-8"><div className="w-6 h-6 border-2 border-purple-500 border-t-transparent rounded-full animate-spin" /></div>
        ) : (
          <>
            {/* Il prezzo va giustificato qui, non lasciato dedurre: chiamare si
                può anche senza pagare, quello che si compra è il relay. */}
            <p className="text-sm text-gray-500 dark:text-gray-400">
              Le chiamate 1:1 sono <b>cifrate end-to-end</b> e non passano da nessun server. Con il
              piano attivo sblocchi il <b>relay Flectos</b>: le chiamate si agganciano anche dietro
              le reti più chiuse, e puoi nascondere il tuo indirizzo IP al contatto. Paghi in
              Lightning, senza account.
            </p>
            <div className="space-y-2">
              {tiers.map((t) => {
                const daily = perDay(t)
                return (
                  <button
                    key={t.id}
                    onClick={() => buy(t.id)}
                    disabled={busy}
                    className="w-full flex items-center justify-between gap-3 p-3 rounded-xl border border-gray-200 dark:border-amoled-border hover:border-primary/60 dark:hover:border-purple-500/60 hover:bg-primary/5 dark:hover:bg-purple-500/10 disabled:opacity-60 transition-colors text-left"
                  >
                    <div>
                      <p className="text-sm font-medium text-gray-900 dark:text-gray-100">{periodLabel(t.id)}</p>
                      {daily && <p className="text-[11px] text-gray-400 dark:text-gray-600">{daily}</p>}
                    </div>
                    <span className="text-sm font-semibold text-primary dark:text-purple-300 shrink-0">{fmtSats(t.priceSat)}</span>
                  </button>
                )
              })}
            </div>
            <p className="text-[11px] text-gray-400 dark:text-gray-600">
              Senza piano le chiamate funzionano lo stesso nella maggior parte dei casi, ma non
              quando la rete di uno dei due è troppo restrittiva. Se hai un tuo server TURN puoi
              usarlo gratis: si imposta qui sotto.
            </p>
            {error && <p className="text-xs text-red-500 dark:text-red-400">{error}</p>}
          </>
        )}
      </div>
    </Modal>
  )
}
