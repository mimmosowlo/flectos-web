import { lazy, Suspense, useState } from 'react'
import { useNavigate } from 'react-router'
import { nip19 } from 'nostr-tools'
import { Modal } from '../ui/Modal'
import { Icon } from '../ui/Icon'
import { SavedMessagesAvatar } from '../ui/SavedMessagesAvatar'
import { useAuthStore } from '../../store/authStore'
import { lookupNip05 } from '../../lib/nostr/nip05'
import { NewGroupModal } from './NewGroupModal'
import type { NostrClient } from '../../lib/nostr/client'
import { useTranslation } from '../../i18n'
import { useMessaggio } from '../../i18n/messaggio'
import { Trans } from '../../i18n/Trans'
import { parseContactInput, type ContactInput } from '../../lib/nostr/contactInput'

// Lazy: la fotocamera e il decodificatore servono solo a chi tocca "Scansiona".
const QrScannerModal = lazy(() => import('./QrScannerModal'))

interface Props {
  onClose: () => void
  onStart: (pubkey: string) => void
  onGroupCreated?: (groupId: string) => void
  nostrClient?: NostrClient | null
  initialInput?: string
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

export function NewChatModal({ onClose, onStart, onGroupCreated, nostrClient, initialInput }: Props) {
  const { t } = useTranslation()
  const publicKey = useAuthStore((s) => s.publicKey)
  const [tab, setTab] = useState<'dm' | 'group'>('dm')
  const [input, setInput] = useState(initialInput ?? '')
  const [error, setError] = useMessaggio()
  const [isLooking, setIsLooking] = useState(false)
  const [scanning, setScanning] = useState(false)
  const navigate = useNavigate()

  const handleSubmit = async () => {
    const val = input.trim()
    if (!val) return

    const parsed = parseContactInput(val)
    if (!parsed) {
      setError({ chiave: 'chat.resolve.invalidEntryRetry' })
      return
    }
    if (parsed.kind === 'groupInvite') {
      onClose()
      navigate('/group/join?' + parsed.query)
      return
    }
    if (parsed.kind === 'nip05') {
      setIsLooking(true)
      setError(null)
      try {
        const pubkey = await lookupNip05(parsed.address)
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

    onStart(parsed.pubkey)
  }

  // Il QR letto torna nel campo e NON avvia la chat: l'utente vede chi e' e
  // conferma. Una pubkey si mostra come npub, la forma che riconosce.
  const onScanned = (_text: string, parsed: ContactInput) => {
    setScanning(false)
    setError(null)
    if (parsed.kind === 'groupInvite') {
      onClose()
      navigate('/group/join?' + parsed.query)
      return
    }
    setInput(parsed.kind === 'pubkey' ? nip19.npubEncode(parsed.pubkey) : parsed.address)
  }

  if (scanning) {
    return (
      <Suspense fallback={null}>
        <QrScannerModal onBack={() => setScanning(false)} onClose={onClose} onResult={onScanned} />
      </Suspense>
    )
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
            className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 touch:min-h-11 bg-gradient-to-br from-primary to-primary-light text-white dark:from-purple-500 dark:to-purple-400 dark:text-amoled-bg"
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
        <div className="flex gap-2">
        <input
          type="text"
          aria-label={t('chat.newChatModal.inputLabel')}
          placeholder={t('chat.newChatModal.placeholder')}
          value={input}
          onChange={(e) => { setInput(e.target.value); setError(null) }}
          onKeyDown={(e) => e.key === 'Enter' && !isLooking && handleSubmit()}
          autoFocus
          className="flex-1 min-w-0 px-4 py-3 border border-gray-200 dark:border-amoled-border rounded-xl text-sm bg-white dark:bg-amoled-elevated text-gray-900 dark:text-gray-100 placeholder:text-gray-400 dark:placeholder:text-gray-600 focus:outline-none focus:ring-2 focus:ring-primary"
          spellCheck={false}
          autoComplete="off"
        />
        <button
          type="button"
          onClick={() => setScanning(true)}
          aria-label={t('chat.qrScan.open')}
          title={t('chat.qrScan.open')}
          className="shrink-0 w-12 rounded-xl border border-gray-200 dark:border-amoled-border text-gray-600 dark:text-gray-300 flex items-center justify-center hover:bg-gray-50 dark:hover:bg-amoled-elevated transition-colors"
        >
          <Icon name="qr" className="w-5 h-5" />
        </button>
        </div>
        {isLooking && (
          <div className="flex items-center gap-2 text-xs text-gray-500 dark:text-gray-400">
            <span className="inline-block w-3 h-3 border-2 border-purple-400 border-t-transparent rounded-full animate-spin" />
            {t('chat.groupForm.resolving')}
          </div>
        )}
        {error && <p className="text-xs text-red-500 dark:text-red-400">{error}</p>}

        {publicKey && (
          <button
            type="button"
            onClick={() => onStart(publicKey)}
            className="w-full flex items-center gap-3 p-3 rounded-xl border border-gray-200 dark:border-amoled-border hover:bg-gray-50 dark:hover:bg-amoled-elevated transition-colors text-left"
          >
            <SavedMessagesAvatar size="sm" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">
                {t('chat.savedMessages.title')}
              </p>
              <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
                {t('chat.savedMessages.shortDesc')}
              </p>
            </div>
          </button>
        )}
      </div>
    </Modal>
  )
}
