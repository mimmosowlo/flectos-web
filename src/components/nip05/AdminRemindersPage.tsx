// Pagina operatore: audit dei promemoria di scadenza NIP-05. I reminder partono
// come DM NIP-17 dal cron SENZA self-copy, quindi l'account di servizio NON li
// vede nella propria mailbox: questa vista li legge da D1 via
// /api/nip05/reminders-log. Mostra: riepilogo, avvisi IN RITARDO/non consegnati,
// e lo storico degli inviati/falliti.
//
// Gate: l'endpoint ammette solo pubkey in ADMIN_PUBKEYS (403 altrimenti).

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { copyText } from '../../lib/clipboard'
import { useNavigate } from 'react-router'
import { nip19 } from 'nostr-tools'
import { useAuthStore } from '../../store/authStore'
import { useProfileStore } from '../../store/profileStore'
import { isRemoteLogin } from '../../lib/nostr/remoteSigner'
import { resolveDisplayName, shortNpub } from '../../lib/displayName'
import { NostrClient } from '../../lib/nostr/client'
import { fetchAndStoreProfile } from '../../lib/nostr/profile'
import {
  listReminderLog,
  type ReminderLogEntry,
  type PendingReminder,
  type ReminderStats,
} from '../../lib/nostr/nip05Register'
import brandIcon from '../../assets/brand-icon.webp'
import { Icon } from '../ui/Icon'
import { LocaleSwitcher } from '../ui/LocaleSwitcher'
import { translate, useTranslation, type Locale } from '../../i18n'
import { useMessaggio, daErrore } from '../../i18n/messaggio'

const DOMAIN = 'flectos.com'
const PAGE_SIZE = 100

// Guscio comune. Il selettore di lingua sta qui e non nel corpo della pagina
// perché questa rotta è raggiungibile SENZA accesso (mostra l'invito a
// entrare), e la convenzione del progetto è che ogni pagina pubblica porti il
// selettore: chi non capisce la lingua attiva non deve poter entrare in un
// vicolo cieco.
function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="h-full overflow-y-auto bg-gray-50 dark:bg-amoled-bg p-4 sm:p-6">
      <div className="mx-auto w-full max-w-3xl flex justify-end pb-3">
        <LocaleSwitcher />
      </div>
      <div className="mx-auto w-full max-w-3xl bg-white dark:bg-amoled-surface rounded-2xl shadow-xl p-5 sm:p-6 space-y-4">
        {children}
      </div>
    </div>
  )
}

// `locale` arriva dal chiamante e non è più `'it-IT'` fisso: erano date
// formattate in italiano anche nell'interfaccia inglese (GLOSSARIO §4.4).
function fmtDateTime(sec: number, locale: Locale): string {
  return new Date(sec * 1000).toLocaleString(locale, {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}
function fmtDate(sec: number, locale: Locale): string {
  return new Date(sec * 1000).toLocaleDateString(locale, { day: '2-digit', month: 'short', year: 'numeric' })
}
// Le soglie sono un plurale vero: in italiano «1 giorno» / «30 giorni». Prima era
// un ternario scritto a mano che funzionava solo per due forme.
function stageLabel(stage: number, locale: Locale): string {
  return translate(locale, 'admin.stage.days', { count: stage })
}
function stageTone(stage: number): string {
  if (stage <= 1) return 'text-red-600 dark:text-red-400'
  if (stage <= 7) return 'text-amber-600 dark:text-amber-400'
  return 'text-gray-500 dark:text-gray-400'
}

// Nome leggibile del titolare + npub copiabile (mai la hex grezza). Il nome
// arriva dal profileStore (popolato in background); finché non c'è, npub corta.
function OwnerCell({ pubkey }: { pubkey: string }) {
  const { t } = useTranslation()
  const profile = useProfileStore((s) => s.profiles[pubkey])
  const [copied, setCopied] = useState(false)
  const label = resolveDisplayName(null, profile, pubkey)
  const npub = useMemo(() => {
    try {
      return nip19.npubEncode(pubkey)
    } catch {
      return ''
    }
  }, [pubkey])
  const isNameKnown = label !== shortNpub(pubkey)

  return (
    <div className="min-w-0">
      {isNameKnown && (
        <span className="block text-gray-900 dark:text-gray-100 truncate max-w-[10rem]">{label}</span>
      )}
      <button
        type="button"
        title={t('admin.copyNpub')}
        onClick={async () => {
          if (!npub) return
          try {
            if (await copyText(npub)) {
              setCopied(true)
              setTimeout(() => setCopied(false), 1500)
            }
          } catch {
            /* clipboard non disponibile */
          }
        }}
        className="font-mono text-[10px] text-gray-500 dark:text-gray-400 hover:text-purple-500 transition-colors inline-flex items-center gap-1"
      >
        {copied ? <><Icon name="check" className="w-3 h-3" /> {t('admin.copied')}</> : shortNpub(pubkey)}
      </button>
    </div>
  )
}

function StatChip({ label, value, tone }: { label: string; value: number; tone: string }) {
  return (
    <div className="rounded-xl border border-gray-200 dark:border-amoled-muted bg-gray-50 dark:bg-amoled-elevated px-3 py-2">
      <div className={`text-lg font-semibold ${tone}`}>{value}</div>
      <div className="text-[11px] text-gray-500 dark:text-gray-400">{label}</div>
    </div>
  )
}

// Escape di un campo per CSV (RFC 4180): racchiude tra virgolette e raddoppia
// eventuali virgolette interne.
function csvCell(v: string | number): string {
  const s = String(v)
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function AdminRemindersPage() {
  const { t, locale } = useTranslation()
  const navigate = useNavigate()
  const { isAuthenticated, loginMethod, hasKey } = useAuthStore()
  const canSign = isRemoteLogin(loginMethod ?? 'generated') || hasKey

  const [rows, setRows] = useState<ReminderLogEntry[]>([])
  const [pending, setPending] = useState<PendingReminder[]>([])
  const [stats, setStats] = useState<ReminderStats | null>(null)
  const [nextBefore, setNextBefore] = useState<number | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useMessaggio()
  const [forbidden, setForbidden] = useState(false)
  const [nameFilter, setNameFilter] = useState('')
  const [appliedFilter, setAppliedFilter] = useState('')

  // Client Nostr dedicato solo alla risoluzione dei nomi profilo (kind:0). Non
  // tocca la chat; chiuso allo smontaggio.
  const clientRef = useRef<NostrClient | null>(null)
  if (!clientRef.current) clientRef.current = new NostrClient([])
  useEffect(() => () => clientRef.current?.close(), [])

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
        if (before == null) {
          setPending(page.pending ?? [])
          setStats(page.stats ?? null)
        }
      } catch (e) {
        // Il test si fa sul messaggio GREZZO: è l'unico che può contenere
        // «403» o «forbidden». Su una chiave tradotta non avrebbe senso, e su un
        // descrittore nemmeno. Quando l'errore non porta messaggio, il ripiego
        // tradotto non avrebbe mai soddisfatto il test: il ramo è equivalente.
        if (e instanceof Error && /negato|admin|403|forbidden/i.test(e.message)) setForbidden(true)
        else setError(daErrore(e, 'admin.loadFailed'))
      } finally {
        setLoading(false)
      }
    },
    [loginMethod],
  )

  useEffect(() => {
    if (isAuthenticated && canSign) void load(null, '')
  }, [isAuthenticated, canSign, load])

  // Risolve in background i nomi dei titolari mostrati (log + in ritardo).
  const { getProfile, isStale } = useProfileStore()
  useEffect(() => {
    const client = clientRef.current
    if (!client) return
    const pubkeys = new Set<string>()
    for (const r of rows) pubkeys.add(r.pubkey_hex)
    for (const p of pending) pubkeys.add(p.pubkey_hex)
    const signal = { cancelled: false }
    for (const pk of pubkeys) {
      if (isStale(pk) || !getProfile(pk)) {
        fetchAndStoreProfile(client, pk, signal).catch(() => {})
      }
    }
    return () => {
      signal.cancelled = true
    }
    // getProfile/isStale sono stabili (zustand); dipendiamo dai dati mostrati.
  }, [rows, pending]) // eslint-disable-line react-hooks/exhaustive-deps

  function applyFilter() {
    const f = nameFilter.trim().toLowerCase()
    setAppliedFilter(f)
    setRows([])
    setNextBefore(null)
    void load(null, f)
  }

  function exportCsv() {
    const header = ['nome', 'npub', 'esito', 'soglia_giorni', 'giorni_alla_scadenza', 'inviato', 'scadenza', 'relay_ok', 'relay_tentati', 'tentativi']
    const lines = rows.map((r) => {
      let npub = ''
      try {
        npub = nip19.npubEncode(r.pubkey_hex)
      } catch {
        npub = r.pubkey_hex
      }
      return [
        `${r.name}@${DOMAIN}`,
        npub,
        r.outcome === 'sent' ? 'inviato' : 'fallito',
        r.stage,
        r.days_left,
        new Date(r.sent_at * 1000).toISOString(),
        new Date(r.expires_at * 1000).toISOString(),
        r.relays_ok,
        r.relays_tried,
        r.attempts,
      ]
        .map(csvCell)
        .join(',')
    })
    const csv = [header.join(','), ...lines].join('\n')
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `reminder-log-${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  // --- non autenticato ------------------------------------------------------
  if (!isAuthenticated) {
    return (
      <Shell>
        <img src={brandIcon} alt="Flectos" className="w-10 h-10 mx-auto rounded-xl ring-1 ring-purple-500/25" />
        <div className="text-center space-y-1">
          <h1 className="text-lg font-semibold text-gray-900 dark:text-gray-100">{t('admin.title')}</h1>
          <p className="text-sm text-gray-500 dark:text-gray-400">
            {t('admin.signInHint')}
          </p>
        </div>
        <button
          onClick={() => navigate('/login')}
          className="w-full py-2.5 touch:min-h-11 bg-purple-600 text-white rounded-xl text-sm font-medium hover:bg-purple-700 transition-colors"
        >
          {t('admin.signIn')}
        </button>
      </Shell>
    )
  }

  return (
    <Shell>
      <div className="flex items-center gap-3">
        <img src={brandIcon} alt="Flectos" className="w-8 h-8 rounded-lg ring-1 ring-purple-500/25" />
        <div className="min-w-0 flex-1">
          <h1 className="text-lg font-semibold text-gray-900 dark:text-gray-100">{t('admin.title')}</h1>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            {t('admin.subtitle')}
          </p>
        </div>
      </div>

      {forbidden ? (
        <div className="rounded-xl bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800/40 p-4 text-sm text-red-700 dark:text-red-300 space-y-1">
          <p className="font-medium">{t('admin.forbiddenTitle')}</p>
          <p className="text-xs opacity-90">
            {t('admin.forbiddenBody')}
          </p>
        </div>
      ) : (
        <>
          {/* riepilogo */}
          {stats && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <StatChip label={t('admin.stat.sentTotal')} value={stats.sent_total} tone="text-gray-900 dark:text-gray-100" />
              <StatChip label={t('admin.stat.last30')} value={stats.sent_30d} tone="text-gray-900 dark:text-gray-100" />
              <StatChip label={t('admin.stat.late')} value={pending.length} tone={pending.length ? 'text-amber-600 dark:text-amber-400' : 'text-gray-400'} />
              <StatChip label={t('admin.stat.failed')} value={stats.failing} tone={stats.failing ? 'text-red-600 dark:text-red-400' : 'text-gray-400'} />
            </div>
          )}

          {/* IN RITARDO / non consegnati */}
          {pending.length > 0 && (
            <div className="space-y-2">
              <h2 className="text-sm font-medium text-amber-700 dark:text-amber-400 flex items-center gap-1.5">
                <Icon name="alert" className="w-4 h-4 shrink-0" /> {t('admin.pending.title', { count: pending.length })}
              </h2>
              <p className="text-[11px] text-gray-500 dark:text-gray-400">
                {t('admin.pending.hint')}
              </p>
              <div className="space-y-1.5">
                {pending.map((p) => (
                  <div
                    key={`${p.name}:${p.due_stage}`}
                    className="rounded-xl border border-amber-200 dark:border-amber-800/40 bg-amber-50 dark:bg-amber-900/15 p-2.5 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <span className="font-mono text-sm text-gray-900 dark:text-gray-100 break-all">
                        {p.name}@{DOMAIN}
                      </span>
                      <OwnerCell pubkey={p.pubkey_hex} />
                    </div>
                    <div className="text-right shrink-0">
                      <div className={`text-xs font-medium ${stageTone(p.due_stage)}`}>
                        {t('admin.pending.stageNotice', { stage: stageLabel(p.due_stage, locale) })}
                      </div>
                      <div className="text-[11px] text-gray-500 dark:text-gray-400">{t('admin.pending.expires', { date: fmtDate(p.expires_at, locale) })}</div>
                      {p.attempts > 0 && (
                        <div className="text-[11px] text-red-600 dark:text-red-400">
                          {t('admin.pending.attempts', { count: p.attempts })}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
              <div className="border-t border-gray-100 dark:border-amoled-muted pt-1" />
            </div>
          )}

          {/* filtro + export */}
          <div className="flex items-center gap-2">
            <div className="flex flex-1 items-center rounded-xl border border-gray-200 dark:border-amoled-muted bg-gray-50 dark:bg-amoled-elevated overflow-hidden focus-within:border-purple-500">
              <input
                value={nameFilter}
                onChange={(e) => setNameFilter(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && applyFilter()}
                placeholder={t('admin.filter.placeholder')}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                className="min-w-0 flex-1 bg-transparent px-3 py-2 text-sm text-gray-900 dark:text-gray-100 outline-none"
              />
            </div>
            <button
              onClick={applyFilter}
              disabled={loading}
              className="px-4 py-2 bg-purple-600 text-white rounded-xl text-sm font-medium hover:bg-purple-700 transition-colors disabled:opacity-50"
            >
              {t('admin.filter.action')}
            </button>
            <button
              onClick={exportCsv}
              disabled={rows.length === 0}
              title={t('admin.filter.export')}
              className="px-3 py-2 border border-gray-200 dark:border-amoled-muted rounded-xl text-sm text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-amoled-elevated transition-colors disabled:opacity-40"
            >
              ↓ CSV
            </button>
          </div>

          {error && (
            <p role="alert" className="text-xs text-red-600 dark:text-red-400">
              {error}
            </p>
          )}

          {!loading && rows.length === 0 && !error && (
            <p className="text-sm text-gray-500 dark:text-gray-400 text-center py-6">
              {appliedFilter
                ? t('admin.empty.filtered', { name: appliedFilter, domain: DOMAIN })
                : t('admin.empty.none')}
            </p>
          )}

          {/* storico inviati/falliti */}
          {rows.length > 0 && (
            <div className="overflow-x-auto -mx-1">
              <table className="w-full text-left text-sm border-collapse">
                <thead>
                  <tr className="text-xs text-gray-500 dark:text-gray-400 border-b border-gray-100 dark:border-amoled-muted">
                    <th className="py-2 pr-3 font-medium">{t('admin.table.owner')}</th>
                    <th className="py-2 pr-3 font-medium">{t('admin.table.outcome')}</th>
                    <th className="py-2 pr-3 font-medium">{t('admin.table.threshold')}</th>
                    <th className="py-2 pr-3 font-medium">{t('admin.table.updated')}</th>
                    <th className="py-2 pr-3 font-medium whitespace-nowrap">{t('admin.table.relay')}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id} className="border-b border-gray-50 dark:border-amoled-elevated align-top">
                      <td className="py-2 pr-3">
                        <span className="font-mono text-gray-900 dark:text-gray-100 break-all">
                          {r.name}@{DOMAIN}
                        </span>
                        <OwnerCell pubkey={r.pubkey_hex} />
                      </td>
                      <td className="py-2 pr-3 whitespace-nowrap">
                        {r.outcome === 'sent' ? (
                          <span className="text-green-600 dark:text-green-400 inline-flex items-center gap-1"><Icon name="check" className="w-3.5 h-3.5" /> {t('admin.outcome.sent')}</span>
                        ) : (
                          <span className="text-red-600 dark:text-red-400 inline-flex items-center gap-1">
                            <Icon name="close" className="w-3.5 h-3.5" /> {t('admin.outcome.failed')}{r.attempts > 1 ? ` ×${r.attempts}` : ''}
                          </span>
                        )}
                      </td>
                      <td className={`py-2 pr-3 whitespace-nowrap font-medium ${stageTone(r.stage)}`}>
                        {stageLabel(r.stage, locale)}
                      </td>
                      <td className="py-2 pr-3 whitespace-nowrap text-gray-600 dark:text-gray-300">
                        {fmtDateTime(r.sent_at, locale)}
                      </td>
                      <td className="py-2 pr-3 whitespace-nowrap">
                        <span className={r.relays_ok > 0 ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'}>
                          {r.relays_ok}/{r.relays_tried}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="flex items-center justify-center pt-1">
            {loading ? (
              <div className="w-6 h-6 rounded-full border-2 border-purple-500 border-t-transparent animate-spin" />
            ) : nextBefore != null ? (
              <button
                onClick={() => void load(nextBefore, appliedFilter)}
                className="px-4 py-2 text-sm text-purple-600 dark:text-purple-400 hover:underline"
              >
                {t('admin.loadMore')}
              </button>
            ) : rows.length > 0 ? (
              <span className="text-xs text-gray-500 dark:text-gray-400">{t('admin.endOfList')}</span>
            ) : null}
          </div>
        </>
      )}

      <button
        onClick={() => navigate('/', { replace: true })}
        className="w-full py-2 touch:min-h-11 text-xs text-gray-500 dark:text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 transition-colors"
      >
        {t('admin.backToApp')}
      </button>
    </Shell>
  )
}
