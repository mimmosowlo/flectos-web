import { useState } from 'react'
import { Modal } from '../ui/Modal'
import { RinunciaRecesso } from '../ui/RinunciaRecesso'
import { Icon } from '../ui/Icon'
import { useEntitlementPurchase } from '../../hooks/useEntitlementPurchase'
import { EntitlementInvoice } from '../ui/EntitlementInvoice'
import { useTranslation, type TranslationKey } from '../../i18n'
import { Trans } from '../../i18n/Trans'

// Acquisto dell'inbox relay (retention SLA). Tier FISSI dal registry generico
// (base 90gg, plus fino a 1 anno). Flusso: reserve/renew → invoice QR → polling.

/** Il `<b>` dei tratti `[[...]]` di `Trans`. */
function Forte({ children }: { children: React.ReactNode }) {
  return <b>{children}</b>
}

const DAY = 86400

/** `locale` è un parametro: la formattazione era fissa su 'it-IT' (GLOSSARIO §4.4). */
function fmtSats(n: number, locale: string): string {
  return `${n.toLocaleString(locale)} sat`
}

/** Chiavi, non frasi: il testo si compone al render, nella lingua viva. */
function tierKeys(id: string): { nome: TranslationKey; periodo: TranslationKey | null } {
  const periodo = id.endsWith('_1y')
    ? 'upgrade.inbox.tier.yearly'
    : id.endsWith('_1m')
    ? 'upgrade.inbox.tier.monthly'
    : null
  const nome = id.startsWith('plus') ? 'upgrade.inbox.tier.plus' : 'upgrade.inbox.tier.base'
  return { nome, periodo }
}

/**
 * La riga della retention, INTERA: prima era composta con
 * `` `Retention ${...}` `` e `${d} giorni`, cioè per concatenazione — e al
 * singolare avrebbe scritto «1 giorni». Ora è una voce con plurale e
 * `Intl.PluralRules` sceglie la forma.
 */
function retentionLabel(
  sec: number | undefined,
  t: ReturnType<typeof useTranslation>['t'],
): string {
  if (!sec) return ''
  const d = Math.round(sec / DAY)
  if (d >= 365) return t('upgrade.inbox.retention.year')
  return t('upgrade.inbox.retention.days', { count: d })
}

export function InboxUpgradeModal({ onClose, onActivated }: { onClose: () => void; onActivated?: () => void }) {
  const { t, locale } = useTranslation()
  const [rinuncia, setRinuncia] = useState(false)
  const { tiers, loadErr, error, busy, pendingTier, flow, activated, expired, buy: purchase } = useEntitlementPurchase('inbox', onActivated)
  const bolt11 = flow?.res.payment?.bolt11 ?? null
  async function buy(tier: string) {
    if (!rinuncia) return
    await purchase(tier, rinuncia)
  }

  return (
    <Modal onClose={onClose} title={t('upgrade.inbox.title')} maxWidth="max-w-md">
      <div className="p-5 space-y-4">
        {activated ? (
          <div className="text-center space-y-3 py-4">
            <div className="w-14 h-14 rounded-full bg-green-100 dark:bg-green-900/30 flex items-center justify-center mx-auto text-green-600 dark:text-green-400">
              <Icon name="check" className="w-7 h-7" />
            </div>
            <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">{t('upgrade.inbox.activated')}</h2>
            <p className="text-sm text-gray-500 dark:text-gray-400">{t('upgrade.inbox.activatedBody')}</p>
            <button onClick={onClose} className="w-full py-2.5 touch:min-h-11 rounded-xl bg-gradient-to-br from-primary to-primary-light text-white dark:from-purple-500 dark:to-purple-400 dark:text-amoled-bg text-sm font-medium">{t('upgrade.done')}</button>
          </div>
        ) : flow && bolt11 ? (
          <EntitlementInvoice bolt11={bolt11} expired={expired} description={t('upgrade.inbox.payInvoice', {
            amount: flow.res.payment?.amount_sat ? ` (${fmtSats(flow.res.payment.amount_sat, locale)})` : '',
          })} />
        ) : loadErr ? (
          <p className="text-sm text-gray-500 dark:text-gray-400">{t('upgrade.inbox.loadErr')}</p>
        ) : !tiers ? (
          <div className="flex justify-center py-8"><div className="w-6 h-6 border-2 border-purple-500 border-t-transparent rounded-full animate-spin" /></div>
        ) : (
          <>
            <p className="text-sm text-gray-500 dark:text-gray-400">
              <Trans k="upgrade.inbox.pitch" code={Forte} />
            </p>
            <RinunciaRecesso id="rinuncia-inbox" accettata={rinuncia} onChange={setRinuncia} />
            <div className="space-y-2">
              {tiers.map((tier) => {
                const { nome, periodo } = tierKeys(tier.id)
                return (
                  <button
                    key={tier.id}
                    onClick={() => buy(tier.id)}
                    disabled={busy || !rinuncia}
                    className="w-full flex items-center justify-between gap-3 p-3 rounded-xl border border-gray-200 dark:border-amoled-border hover:border-primary/60 dark:hover:border-purple-500/60 hover:bg-primary/5 dark:hover:bg-purple-500/10 disabled:opacity-60 transition-colors text-left"
                  >
                    <div>
                      <p className="text-sm font-medium text-gray-900 dark:text-gray-100">
                        {t(nome)}
                        {/* Il «· periodo» compare solo se il tier ha un periodo:
                            prima restava un «· » orfano sui tier senza suffisso. */}
                        {periodo && (
                          <span className="text-gray-500 dark:text-gray-400 font-normal">
                            {' · '}{t(periodo)}
                          </span>
                        )}
                      </p>
                      {tier.quota?.retentionSec ? (
                        <p className="text-[11px] text-gray-500 dark:text-gray-400">
                          {retentionLabel(tier.quota.retentionSec, t)}
                        </p>
                      ) : null}
                    </div>
                    <span className="text-sm font-semibold text-primary dark:text-purple-300 shrink-0">{fmtSats(tier.priceSat, locale)}</span>
                  </button>
                )
              })}
            </div>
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
