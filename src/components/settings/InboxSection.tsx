import { useEffect, useState } from 'react'
import { copyText } from '../../lib/clipboard'
import { Icon } from '../ui/Icon'
import { InboxUpgradeModal } from '../inbox/InboxUpgradeModal'
import { useAuthStore } from '../../store/authStore'
import { type EntitlementStatus } from '../../lib/nostr/entitlementClient'
import { publishInboxDmRelay, inboxRelayUrl, reconcileInboxMembership } from '../../lib/nostr/inbox'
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
  // Perché la verifica non è riuscita, mostrato all'utente. Senza, "non
  // verificabile" è un vicolo cieco: non si sa se riprovare abbia senso, né
  // cosa riferire a chi può aiutare.
  const [perche, setPerche] = useState<string | null>(null)
  const [modal, setModal] = useState(false)
  const [copied, setCopied] = useState(false)
  const optOut = useSettingsStore((st) => (publicKey ? st.inboxOptOut[publicKey] === true : false))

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
            ? "L'indirizzo del relay inbox non è configurato su questo dispositivo: riprovare non aiuta, va reimpostato in Rete → Inbox."
            : `Verifica non riuscita${esito.dettaglio ? ` (${esito.dettaglio})` : ''}. Il piano nel nostro database non è toccato: è la verifica a non essere arrivata.`,
        )
      })
      .catch((e) => {
        setErr(true)
        setPerche(e instanceof Error ? e.message : 'errore sconosciuto')
      })
  }
  useEffect(() => {
    if (publicKey) load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [publicKey])

  const active = status?.active === true
  // `reconcileInboxMembership` restituisce null SOLO se la verifica non è riuscita:
  // chi non ha il piano riceve `active: false`. Quindi err senza dati precedenti
  // significa "non lo so", non "non attiva" — e proporre l'acquisto in quello stato
  // rivende il piano a chi l'ha già pagato (successo su Android col bug R8).
  const unknown = err && status === null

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
            {unknown ? 'Impossibile verificare il piano' : planLabel(status?.tier ?? null)}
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
            {unknown ? 'Non verificabile' : active ? 'Attiva' : 'Non attiva'}
          </span>
        </div>

        {unknown && perche && (
          <p className="text-[11px] text-amber-600 dark:text-amber-400 leading-relaxed">{perche}</p>
        )}

        {err && status !== null && (
          <p className="text-[11px] text-amber-600 dark:text-amber-400">
            Stato non aggiornato: l’ultima verifica non è riuscita.{' '}
            <button onClick={load} className="underline hover:no-underline">Riprova</button>
          </p>
        )}

        {active && publicKey && (
          <div className="bg-gray-50 dark:bg-amoled-elevated rounded-xl p-3 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm text-gray-700 dark:text-gray-300">Ricevi su questo relay</p>
              <p className="text-[11px] text-gray-400 dark:text-gray-600 mt-0.5">
                Spegnendolo, i messaggi tornano a passare solo dai tuoi relay: non perdi il
                piano, ma perdi la retention garantita e i messaggi inviati mentre sei offline
                possono andare persi.
              </p>
            </div>
            <button
              role="switch"
              aria-checked={!optOut}
              aria-label="Ricevi sull'inbox relay"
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
            <p className="text-[11px] text-gray-400 dark:text-gray-600">URL del tuo relay (usabile in altri client Nostr con NIP-42):</p>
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
                <Icon name={copied ? 'check' : 'copy'} className="w-4 h-4" /> {copied ? 'Copiato' : 'Copia'}
              </button>
            </div>
          </div>
        )}

        <button
          onClick={() => (unknown ? load() : setModal(true))}
          className="w-full py-2 rounded-xl bg-gradient-to-br from-primary-light to-purple-500 text-white dark:text-amoled-bg text-sm font-medium hover:brightness-110 transition"
        >
          {unknown ? 'Riprova' : active ? 'Cambia piano / rinnova' : 'Attiva l’inbox'}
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
