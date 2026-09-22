import { useEffect, useState } from 'react'
import { copyText } from '../../lib/clipboard'
import { Icon } from '../ui/Icon'
import { InboxUpgradeModal } from '../inbox/InboxUpgradeModal'
import { useAuthStore } from '../../store/authStore'
import { type EntitlementStatus } from '../../lib/nostr/entitlementClient'
import {
  publishInboxDmRelay,
  inboxRelayUrl,
  reconcileInboxMembership,
  purgeInbox,
  fetchInboxBudget,
} from '../../lib/nostr/inbox'
import { useSettingsStore } from '../../store/settingsStore'
import { useTranslation, type TranslationKey, type TranslationVars } from '../../i18n'
import { useMessaggio, daErrore } from '../../i18n/messaggio'

/** La firma di `t()`: serve a passarla alle funzioni che non sono componenti. */
type Traduci = (key: TranslationKey, vars?: TranslationVars) => string

// Sezione "Inbox relay": stato dell'entitlement + attivazione. L'inbox è un relay
// personale con retention garantita (i messaggi non si perdono per eviction).

function planLabel(tier: string | null, t: Traduci): string {
  if (!tier) return t('settings.inbox.plan.none')
  const plus = tier.startsWith('plus')
  const yearly = tier.endsWith('_1y')
  const monthly = tier.endsWith('_1m')
  if (plus) {
    if (yearly) return t('settings.inbox.plan.plusAnnual')
    if (monthly) return t('settings.inbox.plan.plusMonthly')
    return t('settings.inbox.plan.plus')
  }
  if (yearly) return t('settings.inbox.plan.baseAnnual')
  if (monthly) return t('settings.inbox.plan.baseMonthly')
  return t('settings.inbox.plan.base')
}

/** Byte in MB leggibili: un decimale sotto i 10 MB, intero sopra. */
function mb(bytes: number): string {
  const v = bytes / (1024 * 1024)
  return v < 10 ? v.toFixed(1) : String(Math.round(v))
}

export function InboxSection() {
  const { t } = useTranslation()
  const { loginMethod, publicKey } = useAuthStore()
  const [status, setStatus] = useState<EntitlementStatus | null>(null)
  const [err, setErr] = useState(false)
  // Perché la verifica non è riuscita, mostrato all'utente. Senza, "non
  // verificabile" è un vicolo cieco: non si sa se riprovare abbia senso, né
  // cosa riferire a chi può aiutare.
  const [perche, setPerche] = useMessaggio()
  const [modal, setModal] = useState(false)
  const [copied, setCopied] = useState(false)
  const optOut = useSettingsStore((st) => (publicKey ? st.inboxOptOut[publicKey] === true : false))
  // FL-01: consumo del budget dei messaggi da sconosciuti, e l'azione di recupero.
  // `null` = non ancora letto (o relay muto): la UI dice "controllo…", non inventa 0.
  const [budget, setBudget] = useState<{ used: number; budget: number; evicted: number } | null>(null)
  const [confirmPurge, setConfirmPurge] = useState(false)
  const [purging, setPurging] = useState(false)
  const [purgeResult, setPurgeResult] = useState<string | null>(null)

  function load() {
    setErr(false)
    if (!publicKey) return
    // Stessa riconciliazione dell'avvio (dmRelayExtras ⟵ entitlement) + status per la UI.
    reconcileInboxMembership(publicKey, loginMethod)
      .then((esito) => {
        if (esito.stato) { setStatus(esito.stato); setPerche(null); return }
        setErr(true)
        setPerche(
          esito.motivo === 'host-mancante'
            ? { chiave: 'settings.inbox.reason.hostMissing' }
            : esito.dettaglio
            ? { chiave: 'settings.inbox.reason.failedDetail', vars: { detail: esito.dettaglio } }
            : { chiave: 'settings.inbox.reason.failed' },
        )
      })
      .catch((e) => {
        setErr(true)
        setPerche(daErrore(e, 'settings.inbox.reason.unknownError'))
      })
  }
  function loadBudget() {
    if (!publicKey) return
    void fetchInboxBudget(publicKey, loginMethod).then(setBudget).catch(() => setBudget(null))
  }

  // FL-01: il purge e' distruttivo (perde lo storico degli sconosciuti), quindi
  // chiede conferma e dice quanti messaggi ha eliminato. Non tocca le self-copy
  // del titolare ne' il signaling delle chiamate: quello lo fa il relay.
  async function doPurge() {
    if (!publicKey) return
    setPurging(true)
    const esito = await purgeInbox(publicKey, loginMethod)
    setPurging(false)
    setConfirmPurge(false)
    if (!esito.ok) {
      setPurgeResult(t('settings.inbox.storage.failed'))
      return
    }
    const n = Number(esito.message.replace(/[^0-9]/g, '')) || 0
    setPurgeResult(t('settings.inbox.storage.done', { count: n }))
    loadBudget()
  }

  useEffect(() => {
    if (publicKey) {
      load()
      loadBudget()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [publicKey])

  const active = status?.active === true
  // `reconcileInboxMembership` restituisce null SOLO se la verifica non è riuscita:
  // chi non ha il piano riceve `active: false`. Quindi err senza dati precedenti
  // significa "non lo so", non "non attiva", e proporre l'acquisto in quello stato
  // rivende il piano a chi l'ha già pagato (successo su Android col bug R8).
  const unknown = err && status === null

  return (
    <div className="border-t border-gray-100 dark:border-amoled-border pt-5">
      <h3 className="flex items-center gap-2.5 mb-3">
        <span className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0 bg-[#f3eeff] dark:bg-purple-500/10 text-primary dark:text-purple-300">
          <Icon name="bell" className="w-4 h-4" />
        </span>
        <span className="text-xs font-semibold text-gray-400 dark:text-gray-600 uppercase tracking-wider">{t('settings.inbox.heading')}</span>
      </h3>

      <div className="space-y-3">
        <p className="text-xs text-gray-500 dark:text-gray-400">
          {t('settings.inbox.intro')}
        </p>

        <div className="bg-gray-50 dark:bg-amoled-elevated rounded-xl p-3 flex items-center justify-between">
          <span className="text-sm text-gray-700 dark:text-gray-300">
            {unknown ? t('settings.inbox.unknown') : planLabel(status?.tier ?? null, t)}
          </span>
          <span
            className={`text-xs font-medium ${
              unknown
                ? 'text-amber-600 dark:text-amber-400'
                : active
                  ? 'text-green-600 dark:text-green-400'
                  : 'text-gray-400 dark:text-gray-600'
            }`}
          >
            {unknown ? t('settings.inbox.unverifiable') : active ? t('settings.inbox.active') : t('settings.inbox.inactive')}
          </span>
        </div>

        {unknown && perche && (
          <p className="text-[11px] text-amber-600 dark:text-amber-400 leading-relaxed">{perche}</p>
        )}

        {err && status !== null && (
          <p className="text-[11px] text-amber-600 dark:text-amber-400">
            {t('settings.inbox.stale')}{' '}
            <button onClick={load} className="underline hover:no-underline">{t('settings.retry')}</button>
          </p>
        )}

        {active && publicKey && (
          <div className="bg-gray-50 dark:bg-amoled-elevated rounded-xl p-3 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm text-gray-700 dark:text-gray-300">{t('settings.inbox.receive.title')}</p>
              <p className="text-[11px] text-gray-400 dark:text-gray-600 mt-0.5">
                {t('settings.inbox.receive.note')}
              </p>
            </div>
            <button
              role="switch"
              aria-checked={!optOut}
              aria-label={t('settings.inbox.receive.aria')}
              onClick={() => {
                const spegni = !optOut
                // La scelta si registra PRIMA della pubblicazione: se la rete non
                // c'è, la volontà resta comunque salvata e nessuna
                // riconciliazione la scavalca al prossimo avvio.
                useSettingsStore.getState().setInboxOptOut(publicKey, spegni)
                if (spegni) {
                  useSettingsStore.getState().removeDmRelayExtra(inboxRelayUrl(publicKey))
                } else {
                  useSettingsStore.getState().addDmRelayExtra(inboxRelayUrl(publicKey))
                }
                void publishInboxDmRelay(publicKey, loginMethod, !spegni)
              }}
              className={`shrink-0 mt-0.5 w-10 h-6 rounded-full transition relative ${
                optOut ? 'bg-gray-300 dark:bg-amoled-border' : 'bg-primary dark:bg-purple-500'
              }`}
            >
              <span
                className={`absolute top-1 w-4 h-4 rounded-full bg-white transition-all ${
                  optOut ? 'left-1' : 'left-5'
                }`}
              />
            </button>
          </div>
        )}

        {active && publicKey && !optOut && (
          <div className="space-y-1">
            <p className="text-[11px] text-gray-400 dark:text-gray-600">{t('settings.inbox.url.note')}</p>
            <div className="flex items-center gap-2 bg-gray-50 dark:bg-amoled-elevated rounded-xl p-2">
              <input
                readOnly
                value={inboxRelayUrl(publicKey)}
                onFocus={(e) => e.target.select()}
                className="flex-1 min-w-0 bg-transparent text-xs font-mono text-gray-700 dark:text-gray-300 outline-none truncate"
              />
              <button
                onClick={async () => { if (await copyText(inboxRelayUrl(publicKey))) { setCopied(true); setTimeout(() => setCopied(false), 2000) } }}
                className={`shrink-0 px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 ${copied ? 'bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-300' : 'bg-primary/10 dark:bg-purple-500/10 text-primary dark:text-purple-300 hover:brightness-110'}`}
              >
                <Icon name={copied ? 'check' : 'copy'} className="w-4 h-4" /> {copied ? t('settings.copied') : t('settings.copy')}
              </button>
            </div>

            {/* FL-01 (audit 2026-09-21). I gift wrap degli SCONOSCIUTI hanno un budget
                separato e, quando si riempie, il relay elimina i più vecchi invece di
                rifiutare i nuovi: quel limite deve essere VISIBILE (principio P1 del
                piano di rimedio), altrimenti l'utente scopre la perdita di storico
                quando è già avvenuta. Qui c'è il consumo, quante volte è stato fatto
                spazio, e l'unica azione di recupero che esisteva prima solo come
                `full:` definitivo. */}
            <div className="pt-3 mt-1 space-y-2">
              <div className="flex items-baseline justify-between gap-2">
                <p className="text-xs font-medium text-gray-700 dark:text-gray-300">
                  {t('settings.inbox.storage.title')}
                </p>
                <p className="text-[11px] text-gray-400 dark:text-gray-600">
                  {budget
                    ? t('settings.inbox.storage.usage', {
                        used: mb(budget.used),
                        budget: mb(budget.budget),
                      })
                    : t('settings.inbox.storage.checking')}
                </p>
              </div>
              {budget && budget.evicted > 0 && (
                <p className="text-[11px] text-amber-600 dark:text-amber-400">
                  {t('settings.inbox.storage.evicted', { count: budget.evicted })}
                </p>
              )}
              <p className="text-[11px] text-gray-400 dark:text-gray-600">
                {t('settings.inbox.storage.note')}
              </p>
              {confirmPurge ? (
                <div className="flex gap-2">
                  <button
                    onClick={doPurge}
                    disabled={purging}
                    className="flex-1 py-2 text-xs rounded-xl bg-red-500 text-white hover:bg-red-600 transition-colors font-medium disabled:opacity-50"
                  >
                    {purging ? t('settings.inbox.storage.purging') : t('settings.inbox.storage.confirm')}
                  </button>
                  <button
                    onClick={() => setConfirmPurge(false)}
                    className="flex-1 py-2 text-xs rounded-xl bg-gray-100 dark:bg-amoled-elevated text-gray-600 dark:text-gray-300 hover:bg-gray-200 transition-colors"
                  >
                    {t('chat.action.cancel')}
                  </button>
                </div>
              ) : (
                <button
                  onClick={() => setConfirmPurge(true)}
                  disabled={!budget || budget.used === 0}
                  className="w-full py-2 text-xs rounded-xl border border-gray-200 dark:border-amoled-border text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-amoled-elevated transition-colors disabled:opacity-40"
                >
                  {t('settings.inbox.storage.action')}
                </button>
              )}
              {purgeResult && (
                <p className="text-[11px] text-gray-500 dark:text-gray-400">{purgeResult}</p>
              )}
            </div>
          </div>
        )}

        <button
          onClick={() => (unknown ? load() : setModal(true))}
          className="w-full py-2 rounded-xl bg-gradient-to-br from-primary-light to-purple-500 text-white dark:text-amoled-bg text-sm font-medium hover:brightness-110 transition"
        >
          {unknown ? t('settings.retry') : active ? t('settings.inbox.changePlan') : t('settings.inbox.activate')}
        </button>
      </div>

      {modal && (
        <InboxUpgradeModal
          onClose={() => setModal(false)}
          onActivated={() => {
            load()
            // Delivery: registra l'inbox tra i dmRelayExtras (persistente) e pubblica
            // subito il kind:10050 includendolo → i mittenti recapitano lì.
            if (publicKey) {
              useSettingsStore.getState().addDmRelayExtra(inboxRelayUrl(publicKey))
              void publishInboxDmRelay(publicKey, loginMethod)
            }
          }}
        />
      )}
    </div>
  )
}
