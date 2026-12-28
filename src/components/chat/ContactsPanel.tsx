import { useEffect, useState } from 'react'
import { nip19 } from 'nostr-tools'
import { Modal } from '../ui/Modal'
import { Avatar } from '../ui/Avatar'
import { Icon } from '../ui/Icon'
import { lookupNip05 } from '../../lib/nostr/nip05'
import { fetchAndStoreProfile } from '../../lib/nostr/profile'
import { pushContactList } from '../../lib/nostr/nip51Contacts'
import { resolveDisplayName } from '../../lib/displayName'
import { useAuthStore } from '../../store/authStore'
import { useContactsStore } from '../../store/contactsStore'
import { useProfileStore } from '../../store/profileStore'
import { useNicknameStore } from '../../store/nicknameStore'
import type { NostrClient } from '../../lib/nostr/client'
import { useTranslation } from '../../i18n'
import { useMessaggio } from '../../i18n/messaggio'
import { Trans } from '../../i18n/Trans'

interface Props {
  onClose: () => void
  onStartChat: (pubkey: string) => void
  nostrClient?: NostrClient | null
}

// Rubrica contatti locale: salva pubkey (npub/hex/NIP-05) senza dover avviare una
// chat, per poi aprirle al volo. Nessun dato lascia il device (vedi contactsStore).
/** I tratti `[[...]]` di `Trans`: qui sono i nomi dei formati. */
function Forte({ children }: { children: React.ReactNode }) {
  return <strong>{children}</strong>
}

export function ContactsPanel({ onClose, onStartChat, nostrClient }: Props) {
  const { t } = useTranslation()
  const publicKey = useAuthStore((s) => s.publicKey)
  const loginMethod = useAuthStore((s) => s.loginMethod)
  // Selezionare la mappa stabile e derivare in render: un selettore `?? []` crea un
  // nuovo riferimento a ogni chiamata → loop di render (React #185).
  const contactsByOwner = useContactsStore((s) => s.contacts)
  const contacts = publicKey ? contactsByOwner[publicKey] ?? [] : []
  const addContact = useContactsStore((s) => s.addContact)
  const removeContact = useContactsStore((s) => s.removeContact)
  const { getProfile } = useProfileStore()
  const { getNickname } = useNicknameStore()

  const [input, setInput] = useState('')
  const [error, setError] = useMessaggio()
  const [isLooking, setIsLooking] = useState(false)

  // Recupera nome/avatar dei contatti salvati che non abbiamo ancora in cache.
  useEffect(() => {
    if (!nostrClient) return
    const signal = { cancelled: false }
    contacts.forEach((pubkey) => {
      if (!getProfile(pubkey)) fetchAndStoreProfile(nostrClient, pubkey, signal)
    })
    return () => { signal.cancelled = true }
  }, [contacts, nostrClient]) // eslint-disable-line

  const resolvePubkey = async (val: string): Promise<string | null> => {
    const looksLikeNip05 = val.includes('@') && !val.startsWith('npub1') && !/^[0-9a-f]{64}$/i.test(val)
    if (looksLikeNip05) return lookupNip05(val)
    if (val.startsWith('npub1')) {
      const decoded = nip19.decode(val)
      if (decoded.type !== 'npub') return null
      return decoded.data as string
    }
    return /^[0-9a-f]{64}$/.test(val) ? val : null
  }

  const handleAdd = async () => {
    const val = input.trim()
    if (!val || !publicKey) return
    setError(null)
    setIsLooking(true)
    try {
      const pubkey = await resolvePubkey(val)
      if (!pubkey) {
        setError({ chiave: 'chat.resolve.invalidEntry' })
        return
      }
      addContact(publicKey, pubkey)
      pushContactList(publicKey, loginMethod ?? 'generated')
      setInput('')
    } catch {
      setError({ chiave: 'chat.resolve.searchFailed' })
    } finally {
      setIsLooking(false)
    }
  }

  return (
    <Modal onClose={onClose} title={t('chat.menu.contacts')} maxWidth="max-w-md">
      <div className="p-5 space-y-5">
        <div className="space-y-2">
          <p className="text-sm text-gray-500 dark:text-gray-400">
            <Trans k="chat.contactsPanel.intro" code={Forte} />
          </p>
          <div className="flex gap-2">
            <input
              type="text"
              placeholder={t('chat.contactsPanel.placeholder')}
              value={input}
              onChange={(e) => { setInput(e.target.value); setError(null) }}
              onKeyDown={(e) => e.key === 'Enter' && !isLooking && handleAdd()}
              spellCheck={false}
              className="flex-1 px-4 py-2.5 border border-gray-200 dark:border-amoled-border rounded-xl text-sm bg-white dark:bg-amoled-elevated text-gray-900 dark:text-gray-100 placeholder:text-gray-400 dark:placeholder:text-gray-600 focus:outline-none focus:ring-2 focus:ring-primary"
            />
            <button
              onClick={handleAdd}
              disabled={isLooking || !input.trim()}
              className="shrink-0 px-4 py-2.5 rounded-xl bg-primary text-white text-sm font-medium hover:bg-primary-light transition-colors disabled:opacity-50"
            >
              {isLooking ? '…' : t('chat.action.add')}
            </button>
          </div>
          {error && <p className="text-xs text-red-500">{error}</p>}
        </div>

        {contacts.length === 0 ? (
          <div className="flex flex-col items-center py-8 text-gray-500 dark:text-gray-400">
            <div className="w-14 h-14 rounded-2xl bg-[#f3eeff] dark:bg-purple-500/10 text-primary dark:text-purple-300 flex items-center justify-center mb-3">
              <Icon name="contacts" className="w-7 h-7" />
            </div>
            <p className="text-sm">{t('chat.contactsPanel.empty')}</p>
          </div>
        ) : (
          <ul className="space-y-2">
            {contacts.map((pubkey) => {
              const profile = getProfile(pubkey)
              const name = resolveDisplayName(getNickname(pubkey), profile, pubkey)
              return (
                <li key={pubkey} className="flex items-center gap-3">
                  <Avatar pubkey={pubkey} picture={profile?.picture} name={profile?.display_name ?? profile?.name} size="sm" />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-gray-800 dark:text-gray-200 truncate">{name}</p>
                    <p className="text-xs text-gray-500 dark:text-gray-400 truncate font-mono">{nip19.npubEncode(pubkey).slice(0, 20)}…</p>
                  </div>
                  <button
                    onClick={() => onStartChat(pubkey)}
                    className="shrink-0 px-3 py-1.5 text-xs rounded-lg bg-gradient-to-br from-primary to-primary-light text-white dark:from-purple-500 dark:to-purple-400 dark:text-amoled-bg hover:brightness-110 transition font-medium"
                  >
                    {t('chat.contactsPanel.chat')}
                  </button>
                  <button
                    onClick={() => {
                      if (!publicKey) return
                      removeContact(publicKey, pubkey)
                      pushContactList(publicKey, loginMethod ?? 'generated')
                    }}
                    title={t('chat.contact.remove')}
                    aria-label={t('chat.contact.remove')}
                    className="shrink-0 w-8 h-8 rounded-lg text-gray-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors flex items-center justify-center"
                  >
                    <Icon name="trash" className="w-4 h-4" />
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </Modal>
  )
}
