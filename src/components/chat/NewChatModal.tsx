import { useState } from 'react'
import { nip19 } from 'nostr-tools'
import { Modal } from '../ui/Modal'
import { Icon } from '../ui/Icon'
import { lookupNip05 } from '../../lib/nostr/nip05'
import { NewGroupModal } from './NewGroupModal'
import type { NostrClient } from '../../lib/nostr/client'
import { useTranslation } from '../../i18n'
import { useMessaggio } from '../../i18n/messaggio'
import { Trans } from '../../i18n/Trans'

interface Props {
  onClose: () => void
  onStart: (pubkey: string) => void
  onGroupCreated?: (groupId: string) => void
  nostrClient?: NostrClient | null
}

/** I tratti `[[...]]` di `Trans`: qui sono i nomi dei formati accettati. */
function Forte({ children }: { children: React.ReactNode }) {
  return <strong>{children}</strong>
}

// I marcatori di `Trans` sono di due tipi in questa frase: il grassetto per
// `npub` e `NIP-05`, e il monospace per l'esempio di indirizzo. Nella prima
// traduzione il monospace si era perso, perché `Trans` rendeva un solo tipo per
// frase: è il caso che ha portato alla forma tipizzata `[[m]]...[[/m]]`.
function Mono({ children }: { children: React.ReactNode }) {
  return <span className="font-mono">{children}</span>
}

export function NewChatModal({ onClose, onStart, onGroupCreated, nostrClient }: Props) {
  const { t } = useTranslation()
  const [tab, setTab] = useState<'dm' | 'group'>('dm')
  const [input, setInput] = useState('')
  const [error, setError] = useMessaggio()
  const [isLooking, setIsLooking] = useState(false)

  const handleSubmit = async () => {
    const val = input.trim()
    if (!val) return

    const looksLikeNip05 = val.includes('@') && !val.startsWith('npub1') && !/^[0-9a-f]{64}$/i.test(val)
    if (looksLikeNip05) {
      setIsLooking(true)
      setError(null)
      try {
        const pubkey = await lookupNip05(val)
        if (!pubkey) {
          setError({ chiave: 'chat.resolve.notFoundRetry' })
          return
        }
        onStart(pubkey)
      } catch {
        setError({ chiave: 'chat.resolve.searchFailedNip05' })
      } finally {
        setIsLooking(false)
      }
      return
    }

    try {
      let pubkey = val
      if (val.startsWith('npub1')) {
        const decoded = nip19.decode(val)
        if (decoded.type !== 'npub') throw new Error()
        pubkey = decoded.data as string
      }
      if (!/^[0-9a-f]{64}$/.test(pubkey)) throw new Error()
      onStart(pubkey)
    } catch {
      setError({ chiave: 'chat.resolve.invalidEntryRetry' })
    }
  }

  // Tab gruppo: mostra NewGroupModal con ← per tornare alla tab "Chat privata".
  if (tab === 'group') {
    return (
      <NewGroupModal
        onClose={onClose}
        onBack={() => setTab('dm')}
        onCreated={onGroupCreated ?? (() => onClose())}
        nostrClient={nostrClient ?? null}
      />
    )
  }

  return (
    <Modal
      onClose={onClose}
      title={t('chat.newConversation')}
      footer={
        <div className="flex gap-3">
          <button
            onClick={onClose}
            className="flex-1 py-2.5 touch:min-h-11 rounded-xl border border-gray-200 dark:border-amoled-border text-sm text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-amoled-elevated transition-colors"
          >
            {t('chat.action.cancel')}
          </button>
          <button
            onClick={handleSubmit}
            disabled={isLooking || !input.trim()}
            className="flex-1 py-2.5 touch:min-h-11 rounded-xl bg-primary text-white text-sm font-medium hover:bg-primary-light transition-colors disabled:opacity-50"
          >
            {isLooking ? '…' : t('chat.newChatModal.start')}
          </button>
        </div>
      }
    >
      <div className="p-6 space-y-4">
        {/* Tab DM / Gruppo */}
        <div className="flex rounded-xl overflow-hidden border border-gray-200 dark:border-amoled-border text-xs font-medium">
          <button
            onClick={() => setTab('dm')}
            className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 touch:min-h-11 bg-gradient-to-br from-primary-light to-purple-500 text-white dark:text-amoled-bg"
          >
            <Icon name="chat" className="w-4 h-4" />
            {t('chat.newChatModal.tabPrivate')}
          </button>
          <button
            onClick={() => setTab('group')}
            className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 touch:min-h-11 transition-colors text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-amoled-elevated"
          >
            <Icon name="contacts" className="w-4 h-4" />
            {t('chat.newChatModal.tabGroup')}
          </button>
        </div>

        <p className="text-sm text-gray-500 dark:text-gray-400">
          <Trans k="chat.newChatModal.intro" code={Forte} components={{ m: Mono }} />
        </p>
        <input
          type="text"
          placeholder={t('chat.newChatModal.placeholder')}
          value={input}
          onChange={(e) => { setInput(e.target.value); setError(null) }}
          onKeyDown={(e) => e.key === 'Enter' && !isLooking && handleSubmit()}
          autoFocus
          className="w-full px-4 py-3 border border-gray-200 dark:border-amoled-border rounded-xl text-sm bg-white dark:bg-amoled-elevated text-gray-900 dark:text-gray-100 placeholder:text-gray-400 dark:placeholder:text-gray-600 focus:outline-none focus:ring-2 focus:ring-primary"
          spellCheck={false}
          autoComplete="off"
        />
        {isLooking && (
          <div className="flex items-center gap-2 text-xs text-gray-500 dark:text-gray-400">
            <span className="inline-block w-3 h-3 border-2 border-purple-400 border-t-transparent rounded-full animate-spin" />
            {t('chat.groupForm.resolving')}
          </div>
        )}
        {error && <p className="text-xs text-red-500 dark:text-red-400">{error}</p>}
      </div>
    </Modal>
  )
}
