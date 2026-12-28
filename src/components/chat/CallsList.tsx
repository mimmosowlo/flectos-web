import { useEffect, useMemo, useRef, useState } from 'react'
import { formatDistanceToNow } from 'date-fns'
import { enUS as dataEn, it as dataIt } from 'date-fns/locale'
import { nip19 } from 'nostr-tools'
import { useAuthStore } from '../../store/authStore'
import { useBlockStore } from '../../store/blockStore'
import { useCallStore } from '../../store/callStore'
import { useNicknameStore } from '../../store/nicknameStore'
import { useProfileStore } from '../../store/profileStore'
import { useSettingsStore } from '../../store/settingsStore'
import { fetchAndStoreProfile } from '../../lib/nostr/profile'
import type { NostrClient } from '../../lib/nostr/client'
import type { CallRecord } from '../../lib/calls/callHistory'
import { formatCallLabel, isIncomingMissedCall } from '../../lib/calls/callLabels'
import { resolveDisplayName } from '../../lib/displayName'
import { useTranslation } from '../../i18n'
import { Avatar } from '../ui/Avatar'
import { Icon } from '../ui/Icon'

interface Props {
  calls: readonly CallRecord[]
  nostrClient: NostrClient | null
  onSelectChat: (pubkey: string) => void
  onOpenSettings: () => void
  onNewCall: () => void
}

function safeNpub(pubkey: string): string {
  try {
    return /^[0-9a-f]{64}$/i.test(pubkey) ? nip19.npubEncode(pubkey) : pubkey
  } catch {
    return pubkey
  }
}

export function CallsList({ calls, nostrClient, onSelectChat, onOpenSettings, onNewCall }: Props) {
  const { t, locale } = useTranslation()
  const dataLocale = locale === 'it' ? dataIt : dataEn
  const publicKey = useAuthStore((s) => s.publicKey)
  const blockedByOwner = useBlockStore((s) => s.blocked)
  const profiles = useProfileStore((s) => s.profiles)
  const isStale = useProfileStore((s) => s.isStale)
  const nicknames = useNicknameStore((s) => s.nicknames)
  const callsEnabled = useSettingsStore((s) => s.callsEnabled)
  const videoCallsEnabled = useSettingsStore((s) => s.videoCallsEnabled)
  const inCall = useCallStore((s) => s.session !== null)
  const startCall = useCallStore((s) => s.startCall)

  const [filter, setFilter] = useState<'all' | 'missed'>('all')
  const [search, setSearch] = useState('')
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const blockedSet = useMemo(() => {
    const list = publicKey ? blockedByOwner[publicKey] : undefined
    return new Set((list ?? []).map((p) => p.toLowerCase()))
  }, [publicKey, blockedByOwner])

  const visibleCalls = useMemo(
    () => calls.filter((c) => !blockedSet.has(c.peerPubkey.toLowerCase())),
    [calls, blockedSet],
  )

  useEffect(() => {
    if (!nostrClient) return
    const signal = {
      get cancelled() {
        return !mountedRef.current
      },
    }
    const peers = new Set<string>()
    for (const c of visibleCalls) {
      const peer = c.peerPubkey.toLowerCase()
      if (peers.has(peer)) continue
      peers.add(peer)
      if (isStale(peer)) {
        fetchAndStoreProfile(nostrClient, peer, signal).catch((err) =>
          console.warn('[CallsList] fetchProfile errore:', err),
        )
      }
    }
  }, [visibleCalls, nostrClient, isStale])

  const missedCount = useMemo(
    () => visibleCalls.reduce((n, c) => (isIncomingMissedCall(c) ? n + 1 : n), 0),
    [visibleCalls],
  )

  const q = search.trim().toLowerCase()
  const filtered = useMemo(() => {
    return visibleCalls.filter((call) => {
      if (filter === 'missed' && !isIncomingMissedCall(call)) return false
      if (!q) return true
      const peer = call.peerPubkey.toLowerCase()
      const name = resolveDisplayName(nicknames[peer], profiles[peer], peer).toLowerCase()
      const npub = safeNpub(peer).toLowerCase()
      return name.includes(q) || npub.includes(q)
    })
  }, [visibleCalls, filter, q, nicknames, profiles])

  return (
    <div className="flex flex-col flex-1 min-h-0">
      <div className="px-3 py-2 border-b border-gray-100 dark:border-amoled-border shrink-0 space-y-2">
        {!callsEnabled && (
          <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/25 border border-amber-200 dark:border-amber-900/50">
            <p className="text-xs text-amber-800 dark:text-amber-200 min-w-0">
              {t('calls.tab.disabledNotice')}
            </p>
            <button
              type="button"
              onClick={onOpenSettings}
              className="shrink-0 text-xs font-medium text-amber-900 dark:text-amber-100 underline hover:opacity-80"
            >
              {t('calls.tab.openSettings')}
            </button>
          </div>
        )}

        <div className="flex items-center gap-2">
          <div className="relative flex-1 min-w-0">
            <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none">
              <Icon name="search" className="w-4 h-4" />
            </span>
            <input
              type="text"
              placeholder={t('calls.tab.searchPlaceholder')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-8 py-2 rounded-xl text-xs bg-[#f3eeff] dark:bg-amoled-elevated border-0 text-gray-800 dark:text-gray-200 placeholder:text-gray-500 dark:placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-primary/50"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 flex items-center"
                aria-label={t('chat.search.clear')}
              >
                <Icon name="close" className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          {callsEnabled && (
            <button
              type="button"
              onClick={onNewCall}
              title={t('calls.tab.newCall')}
              aria-label={t('calls.tab.newCall')}
              className="shrink-0 w-9 h-9 touch:w-11 touch:h-11 rounded-xl bg-gradient-to-br from-primary to-primary-light text-white dark:from-purple-500 dark:to-purple-400 dark:text-amoled-bg flex items-center justify-center hover:brightness-110 transition shadow-sm shadow-purple-600/30"
            >
              <Icon name="phone" className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5" role="tablist" aria-label={t('chat.nav.calls')}>
          <button
            type="button"
            role="tab"
            aria-selected={filter === 'all'}
            onClick={() => setFilter('all')}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium transition-colors ${
              filter === 'all'
                ? 'bg-primary text-white'
                : 'bg-gray-100 dark:bg-amoled-elevated text-gray-600 dark:text-gray-300 hover:bg-gray-200/80 dark:hover:bg-amoled-muted'
            }`}
          >
            {t('calls.tab.filterAll')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={filter === 'missed'}
            onClick={() => setFilter('missed')}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium transition-colors ${
              filter === 'missed'
                ? 'bg-primary text-white'
                : 'bg-gray-100 dark:bg-amoled-elevated text-gray-600 dark:text-gray-300 hover:bg-gray-200/80 dark:hover:bg-amoled-muted'
            }`}
          >
            <span>{t('calls.tab.filterMissed')}</span>
            {missedCount > 0 && (
              <span
                className={`px-1.5 py-0.2 rounded-full text-[10px] leading-4 tabular-nums ${
                  filter === 'missed'
                    ? 'bg-white/20 text-white'
                    : 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300'
                }`}
              >
                {missedCount > 99 ? '99+' : missedCount}
              </span>
            )}
          </button>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center flex-1 text-center px-6 py-12 gap-4">
          <div className="w-14 h-14 rounded-2xl bg-[#f3eeff] dark:bg-purple-500/10 text-primary dark:text-purple-300 flex items-center justify-center">
            <Icon name="phone" className="w-7 h-7" />
          </div>
          <div>
            <p className="text-sm font-medium text-gray-700 dark:text-gray-300">
              {filter === 'missed' ? t('calls.tab.emptyMissed') : t('calls.tab.emptyTitle')}
            </p>
            {filter === 'all' && (
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                {t('calls.tab.emptyBody')}
              </p>
            )}
          </div>
          {filter === 'all' && callsEnabled && (
            <button
              type="button"
              onClick={onNewCall}
              className="inline-flex items-center gap-1.5 px-5 py-2 touch:min-h-11 bg-gradient-to-br from-primary to-primary-light text-white dark:from-purple-500 dark:to-purple-400 dark:text-amoled-bg text-sm font-medium rounded-xl hover:brightness-110 transition"
            >
              <Icon name="phone" className="w-4 h-4" />
              {t('calls.tab.newCall')}
            </button>
          )}
        </div>
      ) : (
        <ul className="overflow-y-auto overflow-x-hidden overscroll-x-none flex-1 min-h-0">
          {filtered.map((call) => {
            const peer = call.peerPubkey.toLowerCase()
            const isSelf = Boolean(publicKey && peer === publicKey.toLowerCase())
            const profile = profiles[peer]
            const name = resolveDisplayName(nicknames[peer], profile, peer)
            const missed = isIncomingMissedCall(call)
            const label = formatCallLabel(call, t)
            const timeLabel = formatDistanceToNow(call.startedAt * 1000, {
              addSuffix: true,
              locale: dataLocale,
            })
            const dirIcon = missed ? 'callMissed' : call.direction === 'in' ? 'callIn' : 'callOut'
            const dirColor = missed
              ? 'text-red-600 dark:text-red-400'
              : call.direction === 'in'
              ? 'text-emerald-600 dark:text-emerald-400'
              : 'text-purple-600 dark:text-purple-400'

            return (
              <li
                key={call.callId}
                className="flex items-center gap-1 px-2 border-b border-gray-50 dark:border-amoled-border hover:bg-gray-50 dark:hover:bg-amoled-elevated transition-colors"
              >
                <button
                  type="button"
                  onClick={() => onSelectChat(peer)}
                  aria-label={t('calls.tab.openChat', { name })}
                  className="flex-1 min-w-0 flex items-center gap-3 px-2 py-3 text-left"
                >
                  <Avatar
                    pubkey={peer}
                    picture={profile?.picture}
                    name={profile?.display_name ?? profile?.name}
                    size="md"
                  />
                  <div className="flex-1 min-w-0">
                    <p
                      className={`text-sm font-medium truncate ${
                        missed ? 'text-red-600 dark:text-red-400' : 'text-gray-900 dark:text-gray-100'
                      }`}
                    >
                      {name}
                    </p>
                    <p className="flex items-center gap-1.5 mt-0.5 text-xs text-gray-500 dark:text-gray-400 min-w-0">
                      <span className={`shrink-0 ${dirColor}`}>
                        <Icon name={dirIcon} className="w-3.5 h-3.5" />
                      </span>
                      <span className="truncate">{label}</span>
                      <span aria-hidden="true" className="shrink-0">·</span>
                      <span className="shrink-0">{timeLabel}</span>
                    </p>
                  </div>
                </button>
                {callsEnabled && !isSelf && (
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      disabled={inCall}
                      onClick={(e) => {
                        e.stopPropagation()
                        void startCall(peer, 'voice')
                      }}
                      title={inCall ? t('calls.buttons.alreadyInCall') : t('calls.tab.callVoice', { name })}
                      aria-label={t('calls.tab.callVoice', { name })}
                      className={`w-9 h-9 touch:w-11 touch:h-11 rounded-lg flex items-center justify-center transition-colors ${
                        inCall
                          ? 'text-gray-300 dark:text-gray-700 cursor-not-allowed'
                          : 'text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-amoled-muted hover:text-primary dark:hover:text-purple-300'
                      }`}
                    >
                      <Icon name="phone" className="w-[18px] h-[18px]" />
                    </button>
                    {videoCallsEnabled && (
                      <button
                        type="button"
                        disabled={inCall}
                        onClick={(e) => {
                          e.stopPropagation()
                          void startCall(peer, 'video')
                        }}
                        title={inCall ? t('calls.buttons.alreadyInCall') : t('calls.tab.callVideo', { name })}
                        aria-label={t('calls.tab.callVideo', { name })}
                        className={`w-9 h-9 touch:w-11 touch:h-11 rounded-lg flex items-center justify-center transition-colors ${
                          inCall
                            ? 'text-gray-300 dark:text-gray-700 cursor-not-allowed'
                            : 'text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-amoled-muted hover:text-primary dark:hover:text-purple-300'
                        }`}
                      >
                        <Icon name="video" className="w-[18px] h-[18px]" />
                      </button>
                    )}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
