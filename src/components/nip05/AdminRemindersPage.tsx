// Pagina operatore: audit dei promemoria di scadenza NIP-05 effettivamente
// inviati (route /admin/reminders). I reminder partono come DM NIP-17 dal cron
// SENZA self-copy, quindi l'account di servizio loggato NON li vede nella propria
// mailbox: questa vista li legge da D1 via /api/nip05/reminders-log.
//
// Gate: l'endpoint ammette solo pubkey in ADMIN_PUBKEYS (403 altrimenti). Qui
// non replichiamo la lista admin lato client: proviamo a caricare e, se il
// server risponde 403, mostriamo "accesso negato". Il server resta la verità.

import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuthStore } from '../../store/authStore'
import { isRemoteLogin } from '../../lib/nostr/remoteSigner'
import { listReminderLog, type ReminderLogEntry } from '../../lib/nostr/nip05Register'
import logoSvg from '../../assets/logo.svg'

const DOMAIN = 'flectos.com'
const PAGE_SIZE = 100

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-[100dvh] bg-gray-50 dark:bg-amoled-bg p-4 sm:p-6">
      <div className="mx-auto w-full max-w-3xl bg-white dark:bg-amoled-surface rounded-2xl shadow-xl p-5 sm:p-6 space-y-4">
        {children}
      </div>
    </div>
  )
}

// Data + ora locali: qui serve l'ora (non solo il giorno) per distinguere invii
// ravvicinati e ricostruire il timing reale del cron.
function fmtDateTime(sec: number): string {
  return new Date(sec * 1000).toLocaleString('it-IT', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function fmtDate(sec: number): string {
  return new Date(sec * 1000).toLocaleDateString('it-IT', { day: '2-digit', month: 'short', year: 'numeric' })
}

// Colore della soglia: 1 giorno = urgente (rosso), 7 = ambra, 30 = neutro.
function stageTone(stage: number): string {
  if (stage <= 1) return 'text-red-600 dark:text-red-400'
  if (stage <= 7) return 'text-amber-600 dark:text-amber-400'
  return 'text-gray-500 dark:text-gray-400'
}

export function AdminRemindersPage() {
  const navigate = useNavigate()
  const { isAuthenticated, loginMethod, hasKey } = useAuthStore()
  const canSign = isRemoteLogin(loginMethod ?? 'generated') || hasKey

  const [rows, setRows] = useState<ReminderLogEntry[]>([])
  const [nextBefore, setNextBefore] = useState<number | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [forbidden, setForbidden] = useState(false)
  const [nameFilter, setNameFilter] = useState('')
  const [appliedFilter, setAppliedFilter] = useState('')

  // Carica una pagina. `before=null` = prima pagina (rimpiazza), altrimenti
  // appende (paginazione "carica altri"). `filter` passato esplicito per evitare
  // la race con lo stato appena settato.
  const load = useCallback(
    async (before: number | null, filter: string) => {
      setLoading(true)
      setError(null)
      try {
        const page = await listReminderLog({
          loginMethod: loginMethod ?? 'generated',
          name: filter || undefined,
          limit: PAGE_SIZE,
          before,
        })
        setForbidden(false)
        setNextBefore(page.next_before)
        setRows((prev) => (before == null ? page.reminders : [...prev, ...page.reminders]))
      } catch (e) {
        const msg = e instanceof Error ? e.message : 'Caricamento non riuscito.'
        // 403 dal server = pubkey non in ADMIN_PUBKEYS.
        if (/negato|admin|403|forbidden/i.test(msg)) setForbidden(true)
        else setError(msg)
      } finally {
        setLoading(false)
      }
    },
    [loginMethod],
  )

  // Primo caricamento quando login e chiave sono pronti.
  useEffect(() => {
    if (isAuthenticated && canSign) void load(null, '')
  }, [isAuthenticated, canSign, load])

  function applyFilter() {
    const f = nameFilter.trim().toLowerCase()
    setAppliedFilter(f)
    setRows([])
    setNextBefore(null)
    void load(null, f)
  }

  // --- non autenticato ------------------------------------------------------
  if (!isAuthenticated) {
    return (
      <Shell>
        <img src={logoSvg} alt="Flectos" className="w-10 h-10 mx-auto" />
        <div className="text-center space-y-1">
          <h1 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Audit reminder NIP-05</h1>
          <p className="text-sm text-gray-500 dark:text-gray-400">
            Accedi con l'account di servizio (admin) per vedere gli avvisi inviati.
          </p>
        </div>
        <button
          onClick={() => navigate('/login')}
          className="w-full py-2.5 bg-purple-600 text-white rounded-xl text-sm font-medium hover:bg-purple-700 transition-colors"
        >
          Accedi
        </button>
      </Shell>
    )
  }

  return (
    <Shell>
      <div className="flex items-center gap-3">
        <img src={logoSvg} alt="Flectos" className="w-8 h-8" />
        <div className="min-w-0">
          <h1 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Audit reminder NIP-05</h1>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            Promemoria di scadenza usciti dal servizio. Non visibili nella mailbox (nessuna self-copy).
          </p>
        </div>
      </div>

      {forbidden ? (
        <div className="rounded-xl bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800/40 p-4 text-sm text-red-700 dark:text-red-300 space-y-1">
          <p className="font-medium">Accesso negato.</p>
          <p className="text-xs opacity-90">
            Questa pubkey non è tra gli admin del servizio (ADMIN_PUBKEYS). Accedi con l'account autorizzato.
          </p>
        </div>
      ) : (
        <>
          {/* filtro per nome */}
          <div className="flex items-center gap-2">
            <div className="flex flex-1 items-center rounded-xl border border-gray-200 dark:border-amoled-muted bg-gray-50 dark:bg-amoled-elevated overflow-hidden focus-within:border-purple-500">
              <input
                value={nameFilter}
                onChange={(e) => setNameFilter(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && applyFilter()}
                placeholder="Filtra per nome (es. mario)"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                className="min-w-0 flex-1 bg-transparent px-3 py-2 text-sm text-gray-900 dark:text-gray-100 outline-none"
              />
              <span className="shrink-0 px-3 py-2 text-sm text-gray-400 dark:text-gray-500 font-mono select-none">
                @{DOMAIN}
              </span>
            </div>
            <button
              onClick={applyFilter}
              disabled={loading}
              className="px-4 py-2 bg-purple-600 text-white rounded-xl text-sm font-medium hover:bg-purple-700 transition-colors disabled:opacity-50"
            >
              Filtra
            </button>
          </div>

          {error && (
            <p role="alert" className="text-xs text-red-600 dark:text-red-400">
              {error}
            </p>
          )}

          {/* stato vuoto */}
          {!loading && rows.length === 0 && !error && (
            <p className="text-sm text-gray-400 dark:text-gray-500 text-center py-6">
              {appliedFilter
                ? `Nessun reminder inviato per "${appliedFilter}@${DOMAIN}".`
                : 'Nessun reminder inviato finora.'}
            </p>
          )}

          {/* tabella */}
          {rows.length > 0 && (
            <div className="overflow-x-auto -mx-1">
              <table className="w-full text-left text-sm border-collapse">
                <thead>
                  <tr className="text-xs text-gray-400 dark:text-gray-500 border-b border-gray-100 dark:border-amoled-muted">
                    <th className="py-2 pr-3 font-medium">Nome</th>
                    <th className="py-2 pr-3 font-medium">Soglia</th>
                    <th className="py-2 pr-3 font-medium">Inviato</th>
                    <th className="py-2 pr-3 font-medium">Scadenza</th>
                    <th className="py-2 pr-3 font-medium whitespace-nowrap">Relay</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr
                      key={r.id}
                      className="border-b border-gray-50 dark:border-amoled-elevated align-top"
                    >
                      <td className="py-2 pr-3">
                        <span className="font-mono text-gray-900 dark:text-gray-100 break-all">
                          {r.name}@{DOMAIN}
                        </span>
                        <span className="block font-mono text-[10px] text-gray-400 dark:text-gray-500 break-all">
                          {r.pubkey_hex.slice(0, 16)}…
                        </span>
                      </td>
                      <td className={`py-2 pr-3 whitespace-nowrap font-medium ${stageTone(r.stage)}`}>
                        {r.stage === 1 ? '1 giorno' : `${r.stage} giorni`}
                      </td>
                      <td className="py-2 pr-3 whitespace-nowrap text-gray-600 dark:text-gray-300">
                        {fmtDateTime(r.sent_at)}
                      </td>
                      <td className="py-2 pr-3 whitespace-nowrap text-gray-500 dark:text-gray-400">
                        {fmtDate(r.expires_at)}
                      </td>
                      <td className="py-2 pr-3 whitespace-nowrap">
                        <span
                          className={
                            r.relays_ok > 0
                              ? 'text-green-600 dark:text-green-400'
                              : 'text-red-600 dark:text-red-400'
                          }
                        >
                          {r.relays_ok}/{r.relays_tried}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* carica altri / spinner */}
          <div className="flex items-center justify-center pt-1">
            {loading ? (
              <div className="w-6 h-6 rounded-full border-2 border-purple-500 border-t-transparent animate-spin" />
            ) : nextBefore != null ? (
              <button
                onClick={() => void load(nextBefore, appliedFilter)}
                className="px-4 py-2 text-sm text-purple-600 dark:text-purple-400 hover:underline"
              >
                Carica altri
              </button>
            ) : rows.length > 0 ? (
              <span className="text-xs text-gray-400 dark:text-gray-500">Fine dell'elenco.</span>
            ) : null}
          </div>
        </>
      )}

      <button
        onClick={() => navigate('/', { replace: true })}
        className="w-full py-2 text-xs text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-300 transition-colors"
      >
        Torna all'app
      </button>
    </Shell>
  )
}
