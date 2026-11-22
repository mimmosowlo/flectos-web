import { useEffect, useMemo, useRef, useState } from 'react'
import { copyText } from '../../lib/clipboard'
import { qrToCanvas } from '../../lib/qr'
import { Modal } from '../ui/Modal'
import { Icon } from '../ui/Icon'
import { useThemeStore } from '../../store/themeStore'
import {
  DONATION_LN_ADDRESS,
  FLECTOS_SERVICE_NPUB,
  DONATION_PRESETS_SAT,
  DONATION_MIN_SAT,
  DONATION_MAX_SAT,
} from '../../lib/config/donation'
import { useTranslation } from '../../i18n'
import { useMessaggio } from '../../i18n/messaggio'

// Modale "Sostieni Flectos".
//
// Flusso principale: l'utente sceglie un importo (chip o valore libero) e il
// modale genera una vera invoice Lightning con quell'importo già dentro,
// chiamando il callback LNURL-pay del backend (/api/lnurlp/callback). Mostra
// poi il QR del bolt11, copiabile e apribile nel wallet.
//
// Se il backend Lightning non è raggiungibile (phoenixd non configurato, es. in
// locale) si degrada con eleganza all'indirizzo Lightning statico, sempre
// disponibile in fondo come alternativa "manuale".

/**
 * L'importo segue la lingua ATTIVA: `it` scrive 1.000, `en` scrive 1,000.
 * Era fisso su 'it-IT', quindi la formattazione non seguiva la lingua scelta
 * (GLOSSARIO-i18n.md §4.4).
 */
const fmt = (sats: number, locale: string) => sats.toLocaleString(locale)

// QR riusabile: carica `qrcode` on-demand e ridisegna al cambio di dato/tema.
function QrCanvas({ data, ariaLabel }: { data: string; ariaLabel: string }) {
  const theme = useThemeStore((s) => s.theme)
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    if (!ref.current) return
    const isDark = theme === 'dark'
    // Nessuna guardia di annullamento: il canvas è catturato qui, e se la
    // finestra si chiude durante il caricamento del modulo si disegna su un
    // elemento staccato dal documento, invisibile e innocuo.
    void qrToCanvas(ref.current, data, {
      width: 200,
      margin: 2,
      color: {
        dark: isDark ? '#e2e8f0' : '#000000',
        light: isDark ? '#18181b' : '#ffffff',
      },
    })
  }, [data, theme])
  return <canvas ref={ref} width={200} height={200} className="rounded-xl" aria-label={ariaLabel} />
}

type Copied = 'ln' | 'npub' | 'inv' | null

export function DonateModal({ onClose }: { onClose: () => void }) {
  const { t, locale } = useTranslation()
  // Importo selezionato in sats: da un preset o dal campo libero.
  const [amountSat, setAmountSat] = useState<number>(DONATION_PRESETS_SAT[0])
  const [custom, setCustom] = useState('')
  const [invoice, setInvoice] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useMessaggio()
  const [showAddress, setShowAddress] = useState(false)
  const [copied, setCopied] = useState<Copied>(null)

  const usingCustom = custom.trim() !== ''
  const validAmount =
    Number.isInteger(amountSat) && amountSat >= DONATION_MIN_SAT && amountSat <= DONATION_MAX_SAT

  const npub = FLECTOS_SERVICE_NPUB.trim()
  const npubShort = useMemo(
    () => (npub ? `${npub.slice(0, 12)}…${npub.slice(-6)}` : ''),
    [npub],
  )

  const copy = async (text: string, which: Exclude<Copied, null>) => {
    if (!(await copyText(text))) return
    setCopied(which)
    setTimeout(() => setCopied(null), 2000)
  }

  const pickPreset = (sats: number) => {
    setCustom('')
    setAmountSat(sats)
  }

  const onCustom = (raw: string) => {
    const digits = raw.replace(/\D/g, '').slice(0, 7)
    setCustom(digits)
    setAmountSat(digits ? Number(digits) : NaN)
  }

  // Chiede al callback LNURL-pay un'invoice per l'importo scelto (msat = sat*1000).
  const generate = async () => {
    if (!validAmount) return
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/lnurlp/callback?amount=${amountSat * 1000}`)
      const data = (await res.json()) as { pr?: string; status?: string; reason?: string }
      if (data.status === 'ERROR' || !data.pr) {
        const motivo = data.reason?.trim()
        setError(motivo ? { testo: motivo } : { chiave: 'donate.errorUnavailable' })
        setShowAddress(true) // offri subito la via manuale
        return
      }
      setInvoice(data.pr)
    } catch {
      setError({ chiave: 'donate.errorGenerate' })
      setShowAddress(true) // offri subito la via manuale
    } finally {
      setLoading(false)
    }
  }

  const reset = () => {
    setInvoice(null)
    setError(null)
  }

  return (
    <Modal onClose={onClose} title={t('donate.title')}>
      <div className="p-6 space-y-5">
        <p className="text-sm text-gray-600 dark:text-gray-400 leading-relaxed">
          {t('donate.intro')}
        </p>

        {/* ── Passo invoice: importo scelto, mostra il QR pagabile ─────────── */}
        {invoice ? (
          <div className="flex flex-col items-center gap-3">
            <div className="flex items-center gap-2 text-sm">
              <span className="font-semibold text-gray-900 dark:text-gray-100">
                {fmt(amountSat, locale)} sats
              </span>
              <button
                onClick={reset}
                className="text-xs text-primary dark:text-purple-400 hover:underline"
              >
                {t('donate.changeAmount')}
              </button>
            </div>
            <QrCanvas
              data={`lightning:${invoice}`}
              ariaLabel={t('donate.qrInvoice', { amount: fmt(amountSat, locale) })}
            />
            <button
              onClick={() => copy(invoice, 'inv')}
              className="flex items-center gap-2 max-w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-amoled-border hover:bg-gray-50 dark:hover:bg-amoled-elevated transition-colors"
            >
              <span aria-hidden="true" className="text-amber-500"><Icon name="bolt" className="w-4 h-4" /></span>
              <span className="font-mono text-sm text-gray-700 dark:text-gray-300 truncate">
                {invoice.slice(0, 24)}…
              </span>
              <span className="text-xs text-primary dark:text-purple-400 shrink-0" aria-live="polite">
                {copied === 'inv' ? t('donate.copied') : t('donate.copy')}
              </span>
            </button>
            <a
              href={`lightning:${invoice}`}
              className="w-full text-center px-6 py-3 rounded-xl bg-primary text-white font-medium hover:bg-primary-light transition-colors"
            >
              {t('donate.openWallet')}
            </a>
            <p className="text-xs text-center text-gray-500 dark:text-gray-400 leading-relaxed">
              {t('donate.afterPayment')}
            </p>
          </div>
        ) : (
          /* ── Passo scelta importo ──────────────────────────────────────── */
          <div className="space-y-3">
            <div className="grid grid-cols-4 gap-2">
              {DONATION_PRESETS_SAT.map((sats) => {
                const active = !usingCustom && amountSat === sats
                return (
                  <button
                    key={sats}
                    type="button"
                    aria-pressed={active}
                    onClick={() => pickPreset(sats)}
                    className={`px-2 py-2 rounded-xl border text-sm font-medium transition-colors ${
                      active
                        ? 'border-primary bg-primary/10 text-primary dark:text-purple-300'
                        : 'border-gray-200 dark:border-amoled-border text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-amoled-elevated'
                    }`}
                  >
                    {sats >= 1000 ? `${sats / 1000}k` : sats}
                  </button>
                )
              })}
            </div>
            <label className="flex items-center gap-2 px-3 py-2 rounded-xl border border-gray-200 dark:border-amoled-border focus-within:border-primary transition-colors">
              <input
                inputMode="numeric"
                pattern="[0-9]*"
                value={custom}
                onChange={(e) => onCustom(e.target.value)}
                placeholder={t('donate.customPlaceholder')}
                aria-label={t('donate.customAria')}
                className="flex-1 min-w-0 bg-transparent text-sm text-gray-800 dark:text-gray-200 outline-none placeholder:text-gray-400"
              />
              <span className="text-xs text-gray-500 dark:text-gray-400 shrink-0">sats</span>
            </label>

            {usingCustom && !validAmount && (
              <p className="text-xs text-gray-500 dark:text-gray-400">
                {t('donate.range', {
                  min: fmt(DONATION_MIN_SAT, locale),
                  max: fmt(DONATION_MAX_SAT, locale),
                })}
              </p>
            )}

            {error && (
              <p className="text-xs text-red-600 dark:text-red-400" role="alert">
                {error}
              </p>
            )}

            <button
              type="button"
              onClick={generate}
              disabled={!validAmount || loading}
              className="w-full px-6 py-3 rounded-xl bg-primary text-white font-medium hover:bg-primary-light transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {loading
                ? t('donate.generating')
                : validAmount
                ? t('donate.donateAmount', { amount: fmt(amountSat, locale) })
                : t('donate.donate')}
            </button>
          </div>
        )}

        {/* ── Fallback: indirizzo Lightning statico ───────────────────────── */}
        <div className="border-t border-gray-200 dark:border-amoled-border pt-4">
          <button
            onClick={() => setShowAddress((v) => !v)}
            className="text-xs text-gray-500 dark:text-gray-400 hover:underline"
          >
            {showAddress ? t('donate.hideAddress') : t('donate.preferAddress')}
          </button>
          {showAddress && (
            <div className="flex flex-col items-center gap-3 pt-3">
              {/* Indirizzo NUDO nel QR: `lightning:<address>` non è standard e
                  molti wallet non lo scansionano. La bolt11 sopra usa invece
                  correttamente lo schema `lightning:`. */}
              <QrCanvas
                data={DONATION_LN_ADDRESS}
                ariaLabel={t('donate.qrAddress', { address: DONATION_LN_ADDRESS })}
              />
              <button
                onClick={() => copy(DONATION_LN_ADDRESS, 'ln')}
                className="flex items-center gap-2 max-w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-amoled-border hover:bg-gray-50 dark:hover:bg-amoled-elevated transition-colors"
              >
                <span aria-hidden="true" className="text-amber-500"><Icon name="bolt" className="w-4 h-4" /></span>
                <span className="font-mono text-sm text-gray-700 dark:text-gray-300 truncate">
                  {DONATION_LN_ADDRESS}
                </span>
                <span className="text-xs text-primary dark:text-purple-400 shrink-0" aria-live="polite">
                  {copied === 'ln' ? t('donate.copied') : t('donate.copy')}
                </span>
              </button>
            </div>
          )}
        </div>

        {/* ── Zap Nostr (solo se l'npub del servizio è configurato) ────────── */}
        {npub && (
          <div className="border-t border-gray-200 dark:border-amoled-border pt-4 space-y-2">
            <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100">{t('donate.onNostr')}</h3>
            <p className="text-xs text-gray-500 dark:text-gray-400 leading-relaxed">
              {t('donate.zap')}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <a
                href={`nostr:${npub}`}
                className="px-4 py-2 rounded-xl border border-gray-200 dark:border-amoled-border text-sm hover:bg-gray-50 dark:hover:bg-amoled-elevated transition-colors"
              >
                {t('donate.openClient')}
              </a>
              <button
                onClick={() => copy(npub, 'npub')}
                className="px-4 py-2 rounded-xl border border-gray-200 dark:border-amoled-border text-sm text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-amoled-elevated transition-colors"
                title={npub}
              >
                {copied === 'npub' ? t('donate.copied') : t('donate.copyNpub', { short: npubShort })}
              </button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  )
}
