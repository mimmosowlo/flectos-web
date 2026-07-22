import { useEffect, useState } from 'react'
import { Icon } from '../ui/Icon'
import { InboxUpgradeModal } from '../inbox/InboxUpgradeModal'
import { useAuthStore } from '../../store/authStore'
import { getEntitlementStatus, type EntitlementStatus } from '../../lib/nostr/entitlementClient'
import { publishInboxDmRelay, inboxRelayUrl } from '../../lib/nostr/inbox'
import { useSettingsStore } from '../../store/settingsStore'

// Sezione "Inbox relay": stato dell'entitlement + attivazione. L'inbox è un relay
// personale con retention garantita (i messaggi non si perdono per eviction).

function planLabel(tier: string | null): string {
  if (!tier) return 'Non attiva'
  const name = tier.startsWith('plus') ? 'Plus' : 'Base'
  const period = tier.endsWith('_1y') ? 'annuale' : tier.endsWith('_1m') ? 'mensile' : ''
  return `${name}${period ? ` · ${period}` : ''}`
}

export function InboxSection() {
  const { loginMethod, publicKey } = useAuthStore()
  const [status, setStatus] = useState<EntitlementStatus | null>(null)
  const [err, setErr] = useState(false)
  const [modal, setModal] = useState(false)
  const [copied, setCopied] = useState(false)

  function load() {
    setErr(false)
    getEntitlementStatus({ service: 'inbox', loginMethod })
      .then((s) => {
        setStatus(s)
        // Riconcilia: se l'inbox è attiva, dev'essere nel proprio kind:10050 (via
        // dmRelayExtras, incluso in ogni publish); se non attiva, va tolto. Al primo
        // riconoscimento ripubblica subito il 10050 con l'inbox.
        if (publicKey) {
          const url = inboxRelayUrl(publicKey)
          const had = useSettingsStore.getState().dmRelayExtras.includes(url)
          if (s.active) {
            useSettingsStore.getState().addDmRelayExtra(url)
            if (!had) void publishInboxDmRelay(publicKey, loginMethod)
          } else {
            useSettingsStore.getState().removeDmRelayExtra(url)
          }
        }
      })
      .catch(() => setErr(true))
  }
  useEffect(() => {
    if (publicKey) load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [publicKey])

  const active = status?.active === true

  return (
    <div className="border-t border-gray-100 dark:border-amoled-border pt-5">
      <h3 className="flex items-center gap-2.5 mb-3">
        <span className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0 bg-[#f3eeff] dark:bg-purple-500/10 text-primary dark:text-purple-300">
          <Icon name="bell" className="w-4 h-4" />
        </span>
        <span className="text-xs font-semibold text-gray-400 dark:text-gray-600 uppercase tracking-wider">Inbox relay</span>
      </h3>

      <div className="space-y-3">
        <p className="text-xs text-gray-500 dark:text-gray-400">
          Un relay personale con retention garantita: i tuoi messaggi restano disponibili anche se gli altri relay li scartano.
        </p>

        <div className="bg-gray-50 dark:bg-amoled-elevated rounded-xl p-3 flex items-center justify-between">
          <span className="text-sm text-gray-700 dark:text-gray-300">
            {err ? 'Stato non disponibile' : planLabel(status?.tier ?? null)}
          </span>
          <span className={`text-xs font-medium ${active ? 'text-green-600 dark:text-green-400' : 'text-gray-400 dark:text-gray-600'}`}>
            {active ? 'Attiva' : 'Non attiva'}
          </span>
        </div>

        {active && publicKey && (
          <div className="space-y-1">
            <p className="text-[11px] text-gray-400 dark:text-gray-600">URL del tuo relay (usabile in altri client Nostr con NIP-42):</p>
            <div className="flex items-center gap-2 bg-gray-50 dark:bg-amoled-elevated rounded-xl p-2">
              <input
                readOnly
                value={inboxRelayUrl(publicKey)}
                onFocus={(e) => e.target.select()}
                className="flex-1 min-w-0 bg-transparent text-xs font-mono text-gray-700 dark:text-gray-300 outline-none truncate"
              />
              <button
                onClick={async () => { try { await navigator.clipboard?.writeText(inboxRelayUrl(publicKey)); setCopied(true); setTimeout(() => setCopied(false), 2000) } catch { /* no clipboard */ } }}
                className={`shrink-0 px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 ${copied ? 'bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-300' : 'bg-primary/10 dark:bg-purple-500/10 text-primary dark:text-purple-300 hover:brightness-110'}`}
              >
                <Icon name={copied ? 'check' : 'copy'} className="w-4 h-4" /> {copied ? 'Copiato' : 'Copia'}
              </button>
            </div>
          </div>
        )}

        <button
          onClick={() => setModal(true)}
          className="w-full py-2 rounded-xl bg-gradient-to-br from-primary-light to-purple-500 text-white dark:text-amoled-bg text-sm font-medium hover:brightness-110 transition"
        >
          {active ? 'Cambia piano / rinnova' : 'Attiva l’inbox'}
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
