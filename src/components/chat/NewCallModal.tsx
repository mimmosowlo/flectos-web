import { useEffect, useMemo, useRef, useState } from 'react'
import { nip19 } from 'nostr-tools'
import { Modal } from '../ui/Modal'
import { Avatar } from '../ui/Avatar'
import { Icon } from '../ui/Icon'
import { useAuthStore } from '../../store/authStore'
import { useBlockStore } from '../../store/blockStore'
import { useCallStore } from '../../store/callStore'
import { useChatStore } from '../../store/chatStore'
import { useContactsStore } from '../../store/contactsStore'
import { useNicknameStore } from '../../store/nicknameStore'
import { useProfileStore } from '../../store/profileStore'
import { useSettingsStore } from '../../store/settingsStore'
import { fetchAndStoreProfile } from '../../lib/nostr/profile'
import { parseContactInput } from '../../lib/nostr/contactInput'
import { resolveDisplayName } from '../../lib/displayName'
import type { NostrClient } from '../../lib/nostr/client'
import { useTranslation } from '../../i18n'

interface Props {
  onClose: () => void
  nostrClient: NostrClient | null
}

function safeNpub(pubkey: string): string {
  try {
    return /^[0-9a-f]{64}$/i.test(pubkey) ? nip19.npubEncode(pubkey) : pubkey
  } catch {
    return pubkey
  }
}

export function NewCallModal({ onClose, nostrClient }: Props) {
  const { t } = useTranslation()
  const publicKey = useAuthStore((s) => s.publicKey)
  const contactsByOwner = useContactsStore((s) => s.contacts)
  const blockedByOwner = useBlockStore((s) => s.blocked)
  const conversations = useChatStore((s) => s.conversations)
  const profiles = useProfileStore((s) => s.profiles)
  const isStale = useProfileStore((s) => s.isStale)
  const nicknames = useNicknameStore((s) => s.nicknames)
  const callsEnabled = useSettingsStore((s) => s.callsEnabled)
  const videoCallsEnabled = useSettingsStore((s) => s.videoCallsEnabled)
  const inCall = useCallStore((s) => s.session !== null)
  const startCall = useCallStore((s) => s.startCall)

  const [query, setQuery] = useState('')
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const candidates = useMemo(() => {
    const me = publicKey?.toLowerCase() ?? null
    const blocked = new Set((publicKey ? blockedByOwner[publicKey] ?? [] : []).map((p) => p.toLowerCase()))
    const allPubkeys = new Set<string>()
    for (const pk of publicKey ? contactsByOwner[publicKey] ?? [] : []) {
      allPubkeys.add(pk.toLowerCase())
    }
    for (const conv of conversations) {
      allPubkeys.add(conv.contactPubkey.toLowerCase())
    }
    const rows: { pubkey: string; name: string; npub: string }[] = []
    for (const pk of allPubkeys) {
      if (!/^[0-9a-f]{64}$/.test(pk)) continue
      if (me && pk === me) continue
      if (blocked.has(pk)) continue
      rows.push({
        pubkey: pk,
        name: resolveDisplayName(nicknames[pk], profiles[pk], pk),
        npub: safeNpub(pk),
      })
    }
    rows.sort((a, b) => a.name.localeCompare(b.name))
    return rows
  }, [publicKey, contactsByOwner, blockedByOwner, conversations, nicknames, profiles])

  useEffect(() => {
    if (!nostrClient) return
    const signal = {
      get cancelled() {
        return !mountedRef.current
      },
    }
    for (const c of candidates) {
      if (isStale(c.pubkey)) {
        fetchAndStoreProfile(nostrClient, c.pubkey, signal).catch(() => {})
      }
    }
  }, [candidates, nostrClient, isStale])

  const q = query.trim().toLowerCase()
  const filtered = useMemo(() => {
    if (!q) return candidates
    return candidates.filter((c) => c.name.toLowerCase().includes(q) || c.npub.toLowerCase().includes(q))
  }, [candidates, q])

  const directTarget = useMemo(() => {
    const raw = query.trim()
    if (!raw) return null
    const parsed = parseContactInput(raw)
    if (!parsed || parsed.kind !== 'pubkey') return null
    const pk = parsed.pubkey.toLowerCase()
    if (publicKey && pk === publicKey.toLowerCase()) return null
    const blocked = new Set((publicKey ? blockedByOwner[publicKey] ?? [] : []).map((p) => p.toLowerCase()))
    if (blocked.has(pk)) return null
    if (filtered.some((c) => c.pubkey === pk)) return null
    return {
      pubkey: pk,
      name: resolveDisplayName(nicknames[pk], profiles[pk], pk),
      npub: safeNpub(pk),
    }
  }, [query, publicKey, blockedByOwner, filtered, nicknames, profiles])

  const callAndClose = (pubkey: string, media: 'voice' | 'video') => {
    if (!callsEnabled || inCall) return
    void startCall(pubkey, media)
    onClose()
  }

  return (
    <Modal onClose={onClose} title={t('calls.newModal.title')} maxWidth="max-w-md">
      <div className="p-5 space-y-4">
        <div className="relative">
          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none">
            <Icon name="search" className="w-4 h-4" />
          </span>
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('calls.newModal.searchPlaceholder')}
            spellCheck={false}
            className="w-full pl-9 pr-3 py-2.5 border border-gray-200 dark:border-amoled-border rounded-xl text-sm bg-white dark:bg-amoled-elevated text-gray-900 dark:text-gray-100 placeholder:text-gray-500 dark:placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-primary"
          />
        </div>

        {directTarget && (
          <div className="flex items-center gap-3 p-3 rounded-xl bg-[#f3eeff] dark:bg-purple-500/10 border border-purple-200 dark:border-purple-900/50">
            <Avatar
              pubkey={directTarget.pubkey}
              picture={profiles[directTarget.pubkey]?.picture}
              name={directTarget.name}
              size="sm"
            />
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">
                {t('calls.newModal.directCall')}
              </p>
              <p className="text-xs text-gray-500 dark:text-gray-400 truncate font-mono">
                {directTarget.npub.slice(0, 22)}…
              </p>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                disabled={!callsEnabled || inCall}
                onClick={() => callAndClose(directTarget.pubkey, 'voice')}
                aria-label={t('calls.tab.callVoice', { name: directTarget.name })}
                className="w-9 h-9 touch:w-11 touch:h-11 rounded-lg bg-primary text-white flex items-center justify-center hover:bg-primary-light disabled:opacity-40 transition-colors"
              >
                <Icon name="phone" className="w-4 h-4" />
              </button>
              {videoCallsEnabled && (
                <button
                  type="button"
                  disabled={!callsEnabled || inCall}
                  onClick={() => callAndClose(directTarget.pubkey, 'video')}
                  aria-label={t('calls.tab.callVideo', { name: directTarget.name })}
                  className="w-9 h-9 touch:w-11 touch:h-11 rounded-lg bg-primary text-white flex items-center justify-center hover:bg-primary-light disabled:opacity-40 transition-colors"
                >
                  <Icon name="video" className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
        )}

        {filtered.length === 0 && !directTarget ? (
          <div className="flex flex-col items-center py-8 text-center text-gray-500 dark:text-gray-400">
            <div className="w-12 h-12 rounded-2xl bg-[#f3eeff] dark:bg-purple-500/10 text-primary dark:text-purple-300 flex items-center justify-center mb-3">
              <Icon name="contacts" className="w-6 h-6" />
            </div>
            <p className="text-sm">{t('calls.newModal.empty')}</p>
          </div>
        ) : (
          <ul className="space-y-1 max-h-80 overflow-y-auto">
            {filtered.map((c) => {
              const profile = profiles[c.pubkey]
              return (
                <li
                  key={c.pubkey}
                  className="flex items-center gap-3 px-2 py-2 rounded-xl hover:bg-gray-50 dark:hover:bg-amoled-elevated transition-colors"
                >
                  <Avatar
                    pubkey={c.pubkey}
                    picture={profile?.picture}
                    name={profile?.display_name ?? profile?.name}
                    size="sm"
                  />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">{c.name}</p>
                    <p className="text-xs text-gray-500 dark:text-gray-400 truncate font-mono">
                      {c.npub.slice(0, 20)}…
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      disabled={!callsEnabled || inCall}
                      onClick={() => callAndClose(c.pubkey, 'voice')}
                      title={t('calls.tab.callVoice', { name: c.name })}
                      aria-label={t('calls.tab.callVoice', { name: c.name })}
                      className="w-9 h-9 touch:w-11 touch:h-11 rounded-lg text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-amoled-muted hover:text-primary dark:hover:text-purple-300 disabled:opacity-40 flex items-center justify-center transition-colors"
                    >
                      <Icon name="phone" className="w-[18px] h-[18px]" />
                    </button>
                    {videoCallsEnabled && (
                      <button
                        type="button"
                        disabled={!callsEnabled || inCall}
                        onClick={() => callAndClose(c.pubkey, 'video')}
                        title={t('calls.tab.callVideo', { name: c.name })}
                        aria-label={t('calls.tab.callVideo', { name: c.name })}
                        className="w-9 h-9 touch:w-11 touch:h-11 rounded-lg text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-amoled-muted hover:text-primary dark:hover:text-purple-300 disabled:opacity-40 flex items-center justify-center transition-colors"
                      >
                        <Icon name="video" className="w-[18px] h-[18px]" />
                      </button>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </Modal>
  )
}
