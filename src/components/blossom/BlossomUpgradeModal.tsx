import { pendingTierFromError } from '../../lib/api/errori'
import { useEffect, useState } from 'react'
import { copyText } from '../../lib/clipboard'
import { qrDataUrl } from '../../lib/qr'
import { Modal } from '../ui/Modal'
import { RinunciaRecesso } from '../ui/RinunciaRecesso'
import { Icon } from '../ui/Icon'
import { useAuthStore } from '../../store/authStore'
import {
  fetchCatalog,
  reserveEntitlement,
  renewEntitlement,
  getEntitlementStatus,
  type BlossomPricing,
  type ReserveEntitlementResult,
} from '../../lib/nostr/entitlementClient'
import { useTranslation } from '../../i18n'
import { useMessaggio, daErrore } from '../../i18n/messaggio'

// Modale di acquisto storage Blossom (upsell). Storage PARAMETRICO: l'utente
// sceglie durata (mensile/annuale) e GB (preset o personalizzato), prezzo lineare
// calcolato lato client dalle tariffe. Poi: reserve/renew -> invoice QR -> polling.

interface Props {
  service?: string
  onClose: () => void
  onActivated?: () => void
}

type Period = '1y' | '1m'

/** `locale` è un parametro: la formattazione era fissa su 'it-IT' (GLOSSARIO §4.4). */
function fmtSats(n: number, locale: string): string {
  return `${n.toLocaleString(locale)} sat`
}

export function BlossomUpgradeModal({ onClose, onActivated }: Props) {
  const { t, locale } = useTranslation()
  const { loginMethod } = useAuthStore()
  const [pricing, setPricing] = useState<BlossomPricing | null>(null)
  // L'acquisto non parte senza la presa d'atto sul recesso: vedi RinunciaRecesso.
  const [rinuncia, setRinuncia] = useState(false)
  const [trial, setTrial] = useState<{ tier: string; priceSat: number; mb: number } | null>(null)
  const [boughtLabel, setBoughtLabel] = useState('') // etichetta del tier scelto (per i messaggi)
  const [loadErr, setLoadErr] = useState(false)
  /** Una CHIAVE, non la frase: la frase si compone al render, nella lingua viva. */
  const [error, setError] = useMessaggio()

  const [period, setPeriod] = useState<Period>('1y')
  const [gb, setGb] = useState(2)

  const [busy, setBusy] = useState(false)
  const [pendingTier, setPendingTier] = useState<string | null>(null)
  const [flow, setFlow] = useState<{ res: ReserveEntitlementResult; tier: string } | null>(null)
  const [qr, setQr] = useState<string | null>(null)
  const [activated, setActivated] = useState(false)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    fetchCatalog('blossom')
      .then(({ pricing, tiers }) => {
        if (pricing) setPricing(pricing); else setLoadErr(true)
        // Tier fisso trial (#21): mostrato come opzione d'assaggio a pagamento.
        const t = tiers.find((x) => x.id === 'trial_1m')
        if (t && t.quota?.bytes) setTrial({ tier: t.id, priceSat: t.priceSat, mb: Math.round(t.quota.bytes / (1024 * 1024)) })
      })
      .catch(() => setLoadErr(true))
  }, [])

  const rate = pricing ? (period === '1y' ? pricing.satPerGbYear : pricing.satPerGbMonth) : 0
  const price = rate * gb
  const gbValid = pricing != null && Number.isInteger(gb) && gb >= 1 && gb <= pricing.maxGb

  const bolt11 = flow?.res.payment?.bolt11 ?? null

  // Dopo reserve/renew con invoice reale: QR + polling.
  useEffect(() => {
    if (!flow || !bolt11 || activated) return
    qrDataUrl(bolt11.toUpperCase()).then(setQr).catch(() => setQr(null))
    let stop = false
    const poll = async () => {
      try {
        const s = await getEntitlementStatus({ service: 'blossom', loginMethod })
        if (!stop && s.active && s.tier === flow.tier) {
          setActivated(true)
          onActivated?.()
        }
      } catch {
        /* riprova */
      }
    }
    const id = setInterval(poll, 3000)
    poll()
    return () => {
      stop = true
      clearInterval(id)
    }
  }, [flow, bolt11, activated, loginMethod, onActivated])

  async function buy(tier: string, label: string) {

    // Come sul pulsante: la dichiarazione sul recesso e' una condizione

    // dell'acquisto, non un abbellimento della UI.

    if (!rinuncia) return
    setBusy(true)
    setPendingTier(null)
    setError(null)
    setBoughtLabel(label)
    try {
      let res: ReserveEntitlementResult
      try {
        res = await reserveEntitlement({ service: 'blossom', tier, loginMethod })
      } catch (e) {
        if ((e as { status?: number }).status === 409) {
          res = await renewEntitlement({ service: 'blossom', tier, loginMethod }) // upgrade free/attivo
        } else {
          throw e
        }
      }
      // ATTENZIONE all'ordine. Su renew (upgrade da un tier già attivo, es. free)
      // la risposta ha status: 'active' (lo stato CORRENTE) MA richiede comunque il
      // pagamento: NON è un'attivazione. Regola: se esiste un oggetto `payment` il
      // pagamento è atteso; solo status active SENZA payment = grant gratuito.
      if (res.payment?.bolt11) {
        setFlow({ res, tier }) // invoice reale → QR + polling (attivazione dal settle)
      } else if (res.payment) {
        // payment presente ma senza bolt11 = stub: Lightning non configurato.
        setError({ chiave: 'upgrade.errStubLong' })
      } else if (res.status === 'active') {
        setActivated(true) // nessun pagamento richiesto (grant gratuito)
        onActivated?.()
      } else {
        setError({ chiave: 'upgrade.errPayment' })
      }
    } catch (error) {
      setPendingTier(pendingTierFromError(error))
      setError(daErrore(error, 'upgrade.errGeneric'))
    } finally {
      setBusy(false)
    }
  }

  const pill = (active: boolean) =>
    `flex-1 py-1.5 rounded-lg text-sm font-medium transition-colors ${
      active ? 'bg-white dark:bg-amoled-bg shadow text-gray-900 dark:text-gray-100' : 'text-gray-500 dark:text-gray-400'
    }`
  const chip = (active: boolean) =>
    `px-3 py-1.5 rounded-lg text-sm font-medium border transition-colors ${
      active
        ? 'border-primary/60 dark:border-purple-500/60 bg-primary/5 dark:bg-purple-500/10 text-primary dark:text-purple-300'
        : 'border-gray-200 dark:border-amoled-border text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-amoled-elevated'
    }`

  return (
    <Modal onClose={onClose} title={t('upgrade.space.title')} maxWidth="max-w-md">
      <div className="p-5 space-y-4">
        {activated ? (
          <div className="text-center space-y-3 py-4">
            <div className="w-14 h-14 rounded-full bg-green-100 dark:bg-green-900/30 flex items-center justify-center mx-auto text-green-600 dark:text-green-400">
              <Icon name="check" className="w-7 h-7" />
            </div>
            <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">{t('upgrade.space.activated')}</h2>
            <p className="text-sm text-gray-500 dark:text-gray-400">
              {t('upgrade.space.activatedBody', { label: boughtLabel })}
            </p>
            <button onClick={onClose} className="w-full py-2.5 touch:min-h-11 rounded-xl bg-gradient-to-br from-primary-light to-purple-500 text-white dark:text-amoled-bg text-sm font-medium">{t('upgrade.done')}</button>
          </div>
        ) : flow && bolt11 ? (
          <div className="space-y-3">
            <p className="text-sm text-gray-500 dark:text-gray-400 text-center">
              {t('upgrade.space.payInvoice', {
                amount: flow.res.payment?.amount_sat
                  ? ` (${fmtSats(flow.res.payment.amount_sat, locale)})`
                  : '',
                label: boughtLabel,
              })}
            </p>
            {qr && (
              <a href={`lightning:${bolt11}`} aria-label={t('upgrade.openWalletAria')} className="block w-fit mx-auto rounded-lg">
                <img src={qr} alt={t('upgrade.qrAlt')} className="w-56 h-56 rounded-lg bg-white p-2" />
              </a>
            )}
            <button
              onClick={async () => {
                if (await copyText(bolt11)) { setCopied(true); setTimeout(() => setCopied(false), 2000) }
              }}
              className={`w-full py-2 touch:min-h-11 rounded-xl text-xs font-mono break-all transition-colors ${copied ? 'bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-300' : 'bg-gray-100 dark:bg-amoled-elevated text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-amoled-muted'}`}
            >
              {copied ? <span className="font-sans font-medium inline-flex items-center gap-1.5"><Icon name="check" className="w-4 h-4" /> {t('upgrade.invoiceCopied')}</span> : <>{t('upgrade.invoiceShort', { short: bolt11.slice(0, 28) })}</>}
            </button>
            <div className="flex items-center justify-center gap-2 text-sm text-gray-500 dark:text-gray-400">
              <div className="w-4 h-4 border-2 border-purple-600 border-t-transparent rounded-full animate-spin" aria-hidden />
              <span>{t('upgrade.waiting')}</span>
            </div>
          </div>
        ) : loadErr ? (
          <p className="text-sm text-gray-500 dark:text-gray-400">{t('upgrade.space.loadErr')}</p>
        ) : !pricing ? (
          <div className="flex justify-center py-8"><div className="w-6 h-6 border-2 border-purple-500 border-t-transparent rounded-full animate-spin" /></div>
        ) : (
          <>
            <p className="text-sm text-gray-500 dark:text-gray-400">{t('upgrade.space.pitch')}</p>

            {/* Trial d'assaggio (#21): opzione piccola a pagamento, alternativa ai GB. */}
            {/* Una sola spunta per entrambi i percorsi d'acquisto (prova e GB):
                due caselle per la stessa dichiarazione sarebbero due modi di
                dire la stessa cosa, e la seconda sembrerebbe un'altra rinuncia. */}
            <RinunciaRecesso id="rinuncia-spazio" accettata={rinuncia} onChange={setRinuncia} />

            {trial && (
              <button
                onClick={() => void buy(trial.tier, `${trial.mb} MB`)}
                disabled={busy || !rinuncia}
                className="w-full text-left p-3 rounded-xl border border-primary/40 dark:border-purple-500/40 bg-primary/5 dark:bg-purple-500/10 hover:brightness-105 transition disabled:opacity-60"
              >
                <span className="flex items-center justify-between">
                  <span className="text-sm font-medium text-gray-900 dark:text-gray-100">{t('upgrade.space.trial', { mb: trial.mb })}</span>
                  <span className="text-sm text-primary dark:text-purple-300">{t('upgrade.space.trialPrice', { price: fmtSats(trial.priceSat, locale) })}</span>
                </span>
                <span className="block text-xs text-gray-500 dark:text-gray-400 mt-0.5">{t('upgrade.space.trialBody')}</span>
              </button>
            )}

            {/* durata */}
            <div className="flex gap-1 p-1 bg-gray-100 dark:bg-amoled-elevated rounded-xl">
              <button onClick={() => setPeriod('1y')} className={pill(period === '1y')}>
                {t('upgrade.space.yearly')}{' '}
                <span className="text-[10px] text-green-600 dark:text-green-400">{t('upgrade.space.yearlyBonus')}</span>
              </button>
              <button onClick={() => setPeriod('1m')} className={pill(period === '1m')}>{t('upgrade.space.monthly')}</button>
            </div>

            {/* preset GB */}
            <div>
              <p className="text-xs text-gray-500 dark:text-gray-400 mb-1.5">{t('upgrade.space.howMuch')}</p>
              <div className="flex gap-2 flex-wrap">
                {pricing.presets.map((p) => (
                  <button key={p} onClick={() => setGb(p)} className={chip(gb === p)}>{p} GB</button>
                ))}
              </div>
            </div>

            {/* personalizzato */}
            <label className="flex items-center justify-between gap-3">
              <span className="text-sm text-gray-600 dark:text-gray-400">{t('upgrade.space.custom')}</span>
              <span className="flex items-center gap-1.5">
                <input
                  type="number"
                  min={1}
                  max={pricing.maxGb}
                  value={gb}
                  onChange={(e) => setGb(Math.max(0, Math.floor(Number(e.target.value) || 0)))}
                  className="w-20 py-1.5 px-2 text-right rounded-lg border border-gray-200 dark:border-amoled-border bg-transparent text-sm text-gray-800 dark:text-gray-200"
                />
                <span className="text-sm text-gray-500 dark:text-gray-400">GB</span>
              </span>
            </label>

            {/* prezzo */}
            <div className="bg-gray-50 dark:bg-amoled-elevated rounded-xl p-3 text-center">
              <p className="text-lg font-semibold text-gray-900 dark:text-gray-100">
                {fmtSats(price, locale)}{' '}
                <span className="text-sm font-normal text-gray-500 dark:text-gray-400">
                  {period === '1y' ? t('upgrade.space.perYear') : t('upgrade.space.perMonth')}
                </span>
              </p>
              {period === '1y' && gbValid && (
                <p className="text-[11px] text-gray-500 dark:text-gray-400">
                  {t('upgrade.space.approxPerMonth', { price: fmtSats(Math.round(price / 12), locale) })}
                </p>
              )}
            </div>

            {!gbValid && <p className="text-xs text-amber-600 dark:text-amber-400">
                {t('upgrade.space.invalidGb', { max: pricing.maxGb })}
              </p>}
            {pendingTier && <button type="button" disabled={busy || !rinuncia}
              onClick={() => void buy(pendingTier, pendingTier === 'trial_1m' ? (trial ? `${trial.mb} MB` : t('upgrade.space.trialName')) : `${pendingTier.split('gb_')[0]} GB`)} className="w-full rounded-xl border border-primary px-3 py-2 text-sm text-primary dark:text-purple-300 disabled:opacity-60">
              {t('upgrade.resumePending')}
            </button>}
            {error && <p className="text-xs text-red-500 dark:text-red-400">{error}</p>}

            <button
              onClick={() => void buy(`${gb}gb_${period}`, `${gb} GB`)}
              disabled={!gbValid || busy || !rinuncia}
              className="w-full py-2.5 touch:min-h-11 rounded-xl bg-gradient-to-br from-primary-light to-purple-500 text-white dark:text-amoled-bg text-sm font-medium hover:brightness-110 transition disabled:opacity-60"
            >
              {busy ? t('upgrade.waitingShort') : t('upgrade.space.buy', { gb })}
            </button>
          </>
        )}
      </div>
    </Modal>
  )
}
