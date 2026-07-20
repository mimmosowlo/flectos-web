import { useEffect, useState } from 'react'
import QRCode from 'qrcode'
import { Modal } from '../ui/Modal'
import { Icon } from '../ui/Icon'
import { useAuthStore } from '../../store/authStore'
import {
  fetchTiers,
  reserveEntitlement,
  renewEntitlement,
  getEntitlementStatus,
  type TierCatalogEntry,
  type ReserveEntitlementResult,
} from '../../lib/nostr/entitlementClient'

// Modale di acquisto tier Blossom (upsell 402). Riusa il pattern NIP-05:
// scelta tier -> reserve (o renew se già free attivo -> upgrade) -> invoice QR ->
// polling status fino ad `active`. I prezzi vengono dal catalogo pubblico.

interface Props {
  service?: string
  onClose: () => void
  onActivated?: () => void // es. ritenta il backup dopo l'upgrade
}

function fmtSats(n?: number): string {
  return n != null ? `${n.toLocaleString('it-IT')} sat` : ''
}
function fmtQuota(bytes?: number): string {
  if (bytes == null) return ''
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(0)} GB`
  return `${(bytes / (1024 * 1024)).toFixed(0)} MB`
}
function fmtDuration(sec: number | null): string {
  if (sec == null) return 'a vita'
  const days = Math.round(sec / 86400)
  if (days >= 360) return `${Math.round(days / 365)} anno${days >= 700 ? 'i' : ''}`
  if (days >= 28) return `${Math.round(days / 30)} mesi`
  return `${days} giorni`
}

export function BlossomUpgradeModal({ service = 'blossom', onClose, onActivated }: Props) {
  const { loginMethod } = useAuthStore()
  const [tiers, setTiers] = useState<TierCatalogEntry[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busyTier, setBusyTier] = useState<string | null>(null)
  const [flow, setFlow] = useState<{ tier: string; res: ReserveEntitlementResult } | null>(null)
  const [qr, setQr] = useState<string | null>(null)
  const [activated, setActivated] = useState(false)
  const [copied, setCopied] = useState(false)

  // Carica il catalogo (esclude il tier free: non si acquista).
  useEffect(() => {
    fetchTiers(service)
      .then((all) => setTiers(all.filter((t) => t.priceSat > 0)))
      .catch(() => setError('Impossibile caricare i piani. Riprova.'))
  }, [service])

  const bolt11 = flow?.res.payment?.bolt11 ?? null

  // Dopo reserve/renew con invoice reale: QR + polling dello stato.
  useEffect(() => {
    if (!flow || !bolt11 || activated) return
    QRCode.toDataURL(bolt11.toUpperCase(), { margin: 1, width: 240 }).then(setQr).catch(() => setQr(null))
    let stop = false
    const poll = async () => {
      try {
        const s = await getEntitlementStatus({ service, loginMethod })
        if (!stop && s.active && s.tier === flow.tier) {
          setActivated(true)
          onActivated?.()
        }
      } catch {
        /* riprova al giro dopo */
      }
    }
    const id = setInterval(poll, 3000)
    poll()
    return () => {
      stop = true
      clearInterval(id)
    }
  }, [flow, bolt11, activated, service, loginMethod, onActivated])

  async function choose(tier: string) {
    setBusyTier(tier)
    setError(null)
    try {
      let res: ReserveEntitlementResult
      try {
        res = await reserveEntitlement({ service, tier, loginMethod })
      } catch (e) {
        // Già attivo (es. free lazy) -> upgrade via renew.
        if ((e as { status?: number }).status === 409) {
          res = await renewEntitlement({ service, tier, loginMethod })
        } else {
          throw e
        }
      }
      if (res.status === 'active') {
        // Improbabile per un tier a pagamento, ma gestito: attivato subito.
        setActivated(true)
        onActivated?.()
      } else if (res.payment?.bolt11) {
        setFlow({ tier, res })
      } else {
        setError('Pagamento non disponibile al momento. Riprova tra poco.')
      }
    } catch {
      setError('Operazione non riuscita. Riprova tra poco.')
    } finally {
      setBusyTier(null)
    }
  }

  return (
    <Modal onClose={onClose} title="Aumenta lo spazio" maxWidth="max-w-md">
      <div className="p-5 space-y-4">
        {activated ? (
          <div className="text-center space-y-3 py-4">
            <div className="w-14 h-14 rounded-full bg-green-100 dark:bg-green-900/30 flex items-center justify-center mx-auto text-green-600 dark:text-green-400">
              <Icon name="check" className="w-7 h-7" />
            </div>
            <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Spazio attivato!</h2>
            <p className="text-sm text-gray-500 dark:text-gray-400">Ora puoi completare il backup.</p>
            <button onClick={onClose} className="w-full py-2.5 rounded-xl bg-gradient-to-br from-primary-light to-purple-500 text-white dark:text-amoled-bg text-sm font-medium">Fatto</button>
          </div>
        ) : flow && bolt11 ? (
          <div className="space-y-3">
            <p className="text-sm text-gray-500 dark:text-gray-400 text-center">
              Paga questa invoice Lightning{flow.res.payment?.amount_sat ? ` (${fmtSats(flow.res.payment.amount_sat)})` : ''} per attivare il piano.
            </p>
            {qr && (
              <a href={`lightning:${bolt11}`} aria-label="Apri nel wallet Lightning" className="block w-fit mx-auto rounded-lg">
                <img src={qr} alt="QR invoice Lightning" className="w-56 h-56 rounded-lg bg-white p-2" />
              </a>
            )}
            <button
              onClick={async () => {
                try { await navigator.clipboard?.writeText(bolt11); setCopied(true); setTimeout(() => setCopied(false), 2000) } catch { /* no clipboard */ }
              }}
              className={`w-full py-2 rounded-xl text-xs font-mono break-all transition-colors ${copied ? 'bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-300' : 'bg-gray-100 dark:bg-amoled-elevated text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-amoled-muted'}`}
            >
              {copied ? <span className="font-sans font-medium inline-flex items-center gap-1.5"><Icon name="check" className="w-4 h-4" /> Invoice copiata</span> : <>{bolt11.slice(0, 28)}… (copia)</>}
            </button>
            <div className="flex items-center justify-center gap-2 text-sm text-gray-500 dark:text-gray-400">
              <div className="w-4 h-4 border-2 border-purple-600 border-t-transparent rounded-full animate-spin" aria-hidden />
              <span>In attesa del pagamento…</span>
            </div>
          </div>
        ) : (
          <>
            <p className="text-sm text-gray-500 dark:text-gray-400">Scegli quanto spazio cifrato vuoi su Flectos. Paghi in Lightning, senza account.</p>
            {error && <p className="text-xs text-red-500 dark:text-red-400">{error}</p>}
            {tiers === null ? (
              <div className="flex justify-center py-6"><div className="w-6 h-6 border-2 border-purple-500 border-t-transparent rounded-full animate-spin" /></div>
            ) : (
              <div className="space-y-2">
                {tiers.map((t) => (
                  <button
                    key={t.id}
                    onClick={() => choose(t.id)}
                    disabled={busyTier !== null}
                    className="w-full flex items-center justify-between gap-3 p-3 rounded-xl border border-gray-200 dark:border-amoled-border hover:border-primary/50 dark:hover:border-purple-500/50 hover:bg-gray-50 dark:hover:bg-amoled-elevated transition-colors disabled:opacity-60 text-left"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-gray-800 dark:text-gray-200">
                        {fmtQuota(t.quota?.bytes)} <span className="text-gray-400 dark:text-gray-600 font-normal">· {fmtDuration(t.durationSec)}</span>
                      </p>
                    </div>
                    <span className="shrink-0 text-sm font-semibold text-primary dark:text-purple-300">
                      {busyTier === t.id ? '…' : fmtSats(t.priceSat)}
                    </span>
                  </button>
                ))}
              </div>
            )}
            <p className="text-[11px] text-gray-400 dark:text-gray-600 leading-relaxed">
              Lo spazio è per i tuoi blob cifrati (allegati e backup). Il server vede solo dati illeggibili.
            </p>
          </>
        )}
      </div>
    </Modal>
  )
}
