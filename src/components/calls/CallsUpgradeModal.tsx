import { useState } from 'react'
import { Modal } from '../ui/Modal'
import { RinunciaRecesso } from '../ui/RinunciaRecesso'
import { Icon } from '../ui/Icon'
import { clearIceCache } from '../../lib/calls/iceServers'
import type { TierCatalogEntry } from '../../lib/nostr/entitlementClient'
import { useEntitlementPurchase } from '../../hooks/useEntitlementPurchase'
import { EntitlementInvoice } from '../ui/EntitlementInvoice'
import { useTranslation, type TranslationKey } from '../../i18n'
import { Trans } from '../../i18n/Trans'

// Acquisto del servizio `calls`: sblocca il TURN di Flectos. Tier fissi a tempo
// dal registry (1 giorno / 1 settimana / 1 mese / 1 anno). Stesso flusso di
// InboxUpgradeModal: reserve/renew → invoice QR → polling dello stato.

/** Il `<b>` dei tratti `[[...]]` di `Trans`. */
function Forte({ children }: { children: React.ReactNode }) {
  return <b>{children}</b>
}

const DAY = 86400

/**
 * `locale` è un parametro e non una costante: la formattazione era fissa su
 * 'it-IT', quindi in inglese il prezzo restava scritto all'italiana (GLOSSARIO
 * §4.4, e vale lo stesso per il prezzo al giorno qui sotto).
 */
function fmtSats(n: number, locale: string): string {
  return `${n.toLocaleString(locale)} sat`
}

/**
 * L'etichetta del periodo. `t` arriva da fuori perché questa è una funzione di
 * modulo: passarla è ciò che tiene il componente l'unico punto iscritto al
 * cambio di lingua. Un id sconosciuto resta grezzo, come prima.
 */
function periodLabel(id: string, t: (k: TranslationKey) => string): string {
  switch (id) {
    case '1d': return t('upgrade.period.1d')
    case '1w': return t('upgrade.period.1w')
    case '1m': return t('upgrade.period.1m')
    case '1y': return t('upgrade.period.1y')
    default: return id
  }
}

/**
 * Prezzo al giorno. Con questo listino gli scarti fra i periodi sono sottili
 * (settimana −5%, mese −9%, anno −25% sulla tariffa giornaliera): senza il dato
 * per giorno l'utente non ha modo di capire quale tier gli conviene.
 */
function perDay(tier: TierCatalogEntry): number | null {
  if (!tier.durationSec) return null
  const days = Math.max(1, Math.round(tier.durationSec / DAY))
  if (days === 1) return null
  return Math.round(tier.priceSat / days)
}

export function CallsUpgradeModal({ onClose, onActivated }: { onClose: () => void; onActivated?: () => void }) {
  const { t, locale } = useTranslation()
  const [rinuncia, setRinuncia] = useState(false)
  const { tiers, loadErr, error, busy, pendingTier, flow, activated, expired, buy: purchase } = useEntitlementPurchase('calls', () => {
    // Refresh the TURN configuration immediately after the new term is credited.
    clearIceCache()
    onActivated?.()
  })
  const bolt11 = flow?.res.payment?.bolt11 ?? null
  async function buy(tier: string) {
    if (!rinuncia) return
    await purchase(tier, rinuncia)
  }

  return (
    <Modal onClose={onClose} title={t('upgrade.calls.title')} maxWidth="max-w-md">
      <div className="p-5 space-y-4">
        {activated ? (
          <div className="text-center space-y-3 py-4">
            <div className="w-14 h-14 rounded-full bg-green-100 dark:bg-green-900/30 flex items-center justify-center mx-auto text-green-600 dark:text-green-400">
              <Icon name="check" className="w-7 h-7" />
            </div>
            <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">{t('upgrade.calls.activated')}</h2>
            <p className="text-sm text-gray-500 dark:text-gray-400">
              {t('upgrade.calls.activatedBody')}
            </p>
            <button onClick={onClose} className="w-full py-2.5 touch:min-h-11 rounded-xl bg-gradient-to-br from-primary to-primary-light text-white dark:from-purple-500 dark:to-purple-400 dark:text-amoled-bg text-sm font-medium">{t('upgrade.done')}</button>
          </div>
        ) : flow && bolt11 ? (
          <EntitlementInvoice bolt11={bolt11} expired={expired} description={t('upgrade.calls.payInvoice', {
            amount: flow.res.payment?.amount_sat ? ` (${fmtSats(flow.res.payment.amount_sat, locale)})` : '',
          })} />
        ) : loadErr ? (
          <p className="text-sm text-gray-500 dark:text-gray-400">{t('upgrade.calls.loadErr')}</p>
        ) : !tiers ? (
          <div className="flex justify-center py-8"><div className="w-6 h-6 border-2 border-purple-500 border-t-transparent rounded-full animate-spin" /></div>
        ) : (
          <>
            {/* Il prezzo va giustificato qui, non lasciato dedurre: chiamare si
                può anche senza pagare, quello che si compra è il relay. */}
            <p className="text-sm text-gray-500 dark:text-gray-400">
              <Trans k="upgrade.calls.pitch" code={Forte} />
            </p>
            <RinunciaRecesso id="rinuncia-chiamate" accettata={rinuncia} onChange={setRinuncia} />
            <div className="space-y-2">
              {tiers.map((tier) => {
                const daily = perDay(tier)
                return (
                  <button
                    key={tier.id}
                    onClick={() => buy(tier.id)}
                    disabled={busy || !rinuncia}
                    className="w-full flex items-center justify-between gap-3 p-3 rounded-xl border border-gray-200 dark:border-amoled-border hover:border-primary/60 dark:hover:border-purple-500/60 hover:bg-primary/5 dark:hover:bg-purple-500/10 disabled:opacity-60 transition-colors text-left"
                  >
                    <div>
                      <p className="text-sm font-medium text-gray-900 dark:text-gray-100">{periodLabel(tier.id, t)}</p>
                      {daily !== null && (
                        <p className="text-[11px] text-gray-500 dark:text-gray-400">
                          {t('upgrade.calls.perDay', { price: fmtSats(daily, locale) })}
                        </p>
                      )}
                    </div>
                    <span className="text-sm font-semibold text-primary dark:text-purple-300 shrink-0">{fmtSats(tier.priceSat, locale)}</span>
                  </button>
                )
              })}
            </div>
            <p className="text-[11px] text-gray-500 dark:text-gray-400">
              {t('upgrade.calls.noPlan')}
            </p>
            {pendingTier && <button type="button" disabled={busy || !rinuncia}
              onClick={() => void buy(pendingTier)} className="w-full rounded-xl border border-primary px-3 py-2 text-sm text-primary dark:text-purple-300 disabled:opacity-60">
              {t('upgrade.resumePending')}
            </button>}
            {error && <p className="text-xs text-red-500 dark:text-red-400">{error}</p>}
          </>
        )}
      </div>
    </Modal>
  )
}
