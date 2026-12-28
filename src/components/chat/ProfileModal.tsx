import { lazy, Suspense, useEffect, useState } from 'react'
import { nip19 } from 'nostr-tools'
import { Modal } from '../ui/Modal'
import { useTranslation } from '../../i18n'
import { Avatar } from '../ui/Avatar'
import { Icon } from '../ui/Icon'
import { useProfile } from '../../hooks/useProfile'
import { getProfileMeta, type ProfileMeta } from '../../lib/nostr/profilePublish'
import { resolveDisplayName } from '../../lib/displayName'
import {
  safetyNumber,
  safetyEmojis,
  safetyQrPayload,
  verifyScannedIdentity,
} from '../../lib/nostr/safetyNumber'
import { qrDataUrl } from '../../lib/qr'
import { useConversationPrefsStore } from '../../store/conversationPrefsStore'
import { descriviCambio } from '../../lib/nostr/profileChange'
import { useIdentityChangeStore } from '../../store/identityChangeStore'
import { copyText } from '../../lib/clipboard'
import { useAuthStore } from '../../store/authStore'
import { useNicknameStore } from '../../store/nicknameStore'
import { useContactsStore } from '../../store/contactsStore'
import { pushContactList } from '../../lib/nostr/nip51Contacts'
import type { NostrClient } from '../../lib/nostr/client'

const QrScannerModal = lazy(() => import('./QrScannerModal'))

interface Props {
  pubkey: string
  nostrClient: NostrClient | null
  onClose: () => void
}

// Vista in sola lettura del profilo Nostr (kind:0) di un utente, aperta cliccando
// il suo avatar in chat. Usa la cache profileStore (nome/nip05/verifica) + un fetch
// dei metadati completi (about/website/lud16). Azioni: copia npub, apri chat, salva
// in rubrica. Rispetta showExternalAvatars (via Avatar) per non rivelare l'IP.
export function ProfileModal({ pubkey, nostrClient, onClose }: Props) {
  const { t } = useTranslation()
  const publicKey = useAuthStore((s) => s.publicKey)
  const loginMethod = useAuthStore((s) => s.loginMethod)
  const cached = useProfile(pubkey, nostrClient) // nome, picture, nip05, nip05Verified
  const getNickname = useNicknameStore((s) => s.getNickname)
  const contactsByOwner = useContactsStore((s) => s.contacts)
  const addContact = useContactsStore((s) => s.addContact)
  const removeContact = useContactsStore((s) => s.removeContact)
  const verifiedByOwner = useConversationPrefsStore((s) => s.verified)
  const toggleVerified = useConversationPrefsStore((s) => s.toggleVerified)

  const [meta, setMeta] = useState<ProfileMeta | null>(null)
  const [copied, setCopied] = useState(false)
  const [improntaCopiata, setImprontaCopiata] = useState(false)
  const [showQr, setShowQr] = useState(false)
  const [scanningQr, setScanningQr] = useState(false)
  const [qr, setQr] = useState<string | null>(null)
  const [qrVerdict, setQrVerdict] = useState<'match' | 'mismatch' | null>(null)

  const isSelf = pubkey === publicKey
  const isContact = publicKey ? (contactsByOwner[publicKey] ?? []).includes(pubkey) : false
  const isVerified = publicKey ? (verifiedByOwner[publicKey] ?? []).includes(pubkey.toLowerCase()) : false
  const npub = nip19.npubEncode(pubkey)
  // null se una delle due chiavi manca (non ancora loggati): meglio non
  // mostrare nulla che un'impronta che l'utente confronterebbe in buona fede.
  const impronta = publicKey ? safetyNumber(publicKey, pubkey) : null
  const emojis = publicKey ? safetyEmojis(publicKey, pubkey) : null
  const qrPayload = publicKey ? safetyQrPayload(publicKey, pubkey) : null
  const cambio = useIdentityChangeStore((s) => s.pending[pubkey]) ?? null
  const riconosci = useIdentityChangeStore((s) => s.riconosci)
  const name = resolveDisplayName(getNickname(pubkey), cached, pubkey)

  useEffect(() => {
    if (!showQr || !qrPayload) {
      setQr(null)
      return
    }
    let cancelled = false
    void qrDataUrl(qrPayload, 220)
      .then((url) => { if (!cancelled) setQr(url) })
      .catch(() => { if (!cancelled) setQr(null) })
    return () => { cancelled = true }
  }, [showQr, qrPayload])

  // Metadati completi (about/website/lud16) non presenti nella cache profileStore.
  useEffect(() => {
    let cancelled = false
    getProfileMeta(pubkey).then(m => { if (!cancelled) setMeta(m) }).catch(() => {})
    return () => { cancelled = true }
  }, [pubkey])

  const about = meta?.about?.trim()
  const website = meta?.website?.trim()
  const lud16 = meta?.lud16?.trim()
  const websiteOk = website && /^https:\/\//i.test(website)

  const copyNpub = async () => {
    if (await copyText(npub)) {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    }
  }

  const openChat = () => {
    onClose()
    // Riusa l'handler globale di ChatLayout (naviga alla conversazione DM).
    window.dispatchEvent(new CustomEvent('nostr:open-conversation', { detail: { conversationId: pubkey } }))
  }

  const toggleContact = () => {
    if (!publicKey) return
    if (isContact) removeContact(publicKey, pubkey)
    else addContact(publicKey, pubkey)
    pushContactList(publicKey, loginMethod ?? 'generated')
  }

  if (scanningQr && publicKey && !isSelf) {
    return (
      <Suspense fallback={null}>
        <QrScannerModal
          onBack={() => setScanningQr(false)}
          onClose={() => setScanningQr(false)}
          title={t('chat.profileModal.verifyQr')}
          onRawScan={(raw) => {
            const v = verifyScannedIdentity(raw, publicKey, pubkey)
            if (v === 'invalid') return { done: false, errorKey: 'chat.profileModal.qrInvalid' }
            if (v === 'match' && !isVerified) toggleVerified(publicKey, pubkey)
            setQrVerdict(v)
            setScanningQr(false)
            return { done: true }
          }}
        />
      </Suspense>
    )
  }

  return (
    <Modal onClose={onClose} title={t('chat.profileModal.title')} maxWidth="max-w-sm">
      <div className="p-5 flex flex-col items-center text-center gap-3">
        <Avatar pubkey={pubkey} picture={cached?.picture} name={cached?.display_name ?? cached?.name} size="lg" />

        <div className="min-w-0 w-full">
          <p className="text-base font-semibold text-gray-900 dark:text-gray-100 truncate">
            {name}{isSelf && <span className="text-gray-500 dark:text-gray-400 font-normal"> {t('chat.profileModal.you')}</span>}
          </p>
          {cached?.nip05 && (
            <p className="text-xs mt-0.5 flex items-center justify-center gap-1">
              <span className={
                cached.nip05Verified === true ? 'text-emerald-600 dark:text-emerald-400'
                  : cached.nip05Verified === false ? 'text-gray-500 dark:text-gray-400 line-through'
                  : 'text-gray-500 dark:text-gray-400'
              }>
                {cached.nip05.replace(/^_@/, '')}
              </span>
              {cached.nip05Verified === true && <span className="text-emerald-600 dark:text-emerald-400 inline-flex" aria-label={t('chat.nip05.verifiedShort')}><Icon name="check" className="w-3.5 h-3.5" /></span>}
            </p>
          )}
        </div>

        {about && (
          <p className="text-sm text-gray-600 dark:text-gray-300 whitespace-pre-wrap break-words max-h-40 overflow-y-auto w-full">
            {about}
          </p>
        )}

        <div className="w-full space-y-1.5 text-left">
          <button
            onClick={copyNpub}
            className="w-full flex items-center gap-2 px-3 py-2 rounded-lg bg-gray-50 dark:bg-amoled-elevated hover:bg-gray-100 dark:hover:bg-amoled-muted transition-colors"
            title={t('chat.profileModal.copyNpub')}
          >
            <span className="text-xs text-gray-500 dark:text-gray-400 shrink-0">npub</span>
            <span className="text-xs font-mono text-gray-600 dark:text-gray-300 truncate flex-1">{npub}</span>
            <span className="text-xs text-primary dark:text-purple-300 shrink-0 inline-flex items-center gap-1">{copied ? <><Icon name="check" className="w-3.5 h-3.5" /> {t('chat.action.copied')}</> : t('chat.action.copy')}</span>
          </button>

          {/* Numero di sicurezza. Nome e badge NIP-05 vengono entrambi da un
              kind:0, e il NIP-05 lo verifica il dominio DICHIARATO dentro
              quell'evento: chi controlla attacker.com ottiene un badge verde
              per alice@attacker.com. Verificare gli eventi impedisce a un relay
              di manomettere il profilo di Alice, ma non aiuta se la pubkey che
              credi di Alice non e' mai stata sua. Contro quel caso serve un
              confronto FUORI BANDA, e finora non c'era niente da confrontare. */}
          {/* Cambio di identita' apparente (F-19, seconda meta').
              L'avviso sta QUI, sopra il numero di sicurezza, perche' e' la
              coppia che serve: "questo profilo e' cambiato" da solo non dice
              cosa fare, e il numero da solo nessuno lo confronta senza un
              motivo. Insieme sono una domanda e la risposta. */}
          {cambio && (
            <div className="w-full px-3 py-2 rounded-lg border border-amber-300 dark:border-amber-900/50 bg-amber-50 dark:bg-amber-950/20 space-y-1">
              <p className="text-xs font-medium text-amber-800 dark:text-amber-300">
                {descriviCambio(cambio.cambi)}
              </p>
              <ul className="text-[11px] text-amber-700 dark:text-amber-400 space-y-0.5">
                {cambio.cambi.map((c) => (
                  <li key={c.campo} className="break-all">
                    <span className="line-through opacity-70">{c.prima}</span>
                    {' → '}
                    <span className="font-medium">{c.dopo}</span>
                  </li>
                ))}
              </ul>
              <p className="text-[11px] leading-snug text-amber-700 dark:text-amber-400">
                {t('chat.profileModal.changedExplain')}
              </p>
              <button
                type="button"
                onClick={() => riconosci(pubkey)}
                className="text-xs text-amber-800 dark:text-amber-300 underline"
              >
                {t('chat.profileModal.dismissChanged')}
              </button>
            </div>
          )}

          {impronta && (
            <div className="w-full px-3 py-2.5 rounded-lg bg-gray-50 dark:bg-amoled-elevated space-y-2">
              {emojis && (
                <div className="flex items-center justify-center gap-2 py-1 text-xl tracking-widest select-none" aria-label={t('chat.profileModal.safetyEmojis')}>
                  {emojis.map((em, i) => (
                    <span key={i}>{em}</span>
                  ))}
                </div>
              )}
              <div className="flex items-center gap-2">
                <span className="text-xs text-gray-500 dark:text-gray-400 shrink-0">{t('chat.profileModal.safetyLabel')}</span>
                <span className="text-xs font-mono tracking-wider text-gray-700 dark:text-gray-200 flex-1">
                  {impronta}
                </span>
                <button
                  type="button"
                  onClick={async () => {
                    if (await copyText(impronta)) {
                      setImprontaCopiata(true)
                      setTimeout(() => setImprontaCopiata(false), 1500)
                    }
                  }}
                  className="text-xs text-primary dark:text-purple-300 shrink-0 inline-flex items-center gap-1"
                  title={t('chat.profileModal.copySafetyNumber')}
                >
                  {improntaCopiata ? <><Icon name="check" className="w-3.5 h-3.5" /> {t('chat.action.copied')}</> : t('chat.action.copy')}
                </button>
              </div>
              <p className="text-[11px] leading-snug text-gray-500 dark:text-gray-400">
                {isSelf
                  ? t('chat.profileModal.safetySelf')
                  : t('chat.profileModal.safetyOther')}
              </p>
              {!isSelf && publicKey && (
                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={() => toggleVerified(publicKey, pubkey)}
                    className={`w-full py-2 px-3 rounded-lg text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 ${
                      isVerified
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20'
                        : 'bg-primary/10 text-primary dark:text-purple-300 hover:bg-primary/15'
                    }`}
                  >
                    <Icon name="check" className="w-3.5 h-3.5" />
                    {isVerified ? t('chat.profileModal.verifiedBadge') : t('chat.profileModal.markVerified')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowQr((prev) => !prev)}
                    className="w-full py-2 px-3 rounded-lg text-xs font-medium border border-gray-200 dark:border-amoled-border text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-amoled-muted transition-colors flex items-center justify-center gap-1.5"
                  >
                    <Icon name="camera" className="w-3.5 h-3.5" />
                    {showQr ? t('chat.profileModal.hideQr') : t('chat.profileModal.verifyQr')}
                  </button>
                  {showQr && (
                    <div className="rounded-xl bg-white dark:bg-amoled-surface border border-gray-200 dark:border-amoled-border p-3 space-y-2.5 text-center">
                      {qr && (
                        <div className="bg-white rounded-lg p-2 inline-block mx-auto">
                          <img src={qr} alt={t('chat.profileModal.verifyQr')} className="w-44 h-44 mx-auto rounded-lg" />
                        </div>
                      )}
                      <p className="text-[11px] leading-snug text-gray-600 dark:text-gray-400">
                        {t('chat.profileModal.qrHint')}
                      </p>
                      <button
                        type="button"
                        onClick={() => setScanningQr(true)}
                        className="w-full py-2 px-3 rounded-lg bg-primary dark:bg-purple-500 text-white dark:text-amoled-bg text-xs font-semibold hover:brightness-110 transition flex items-center justify-center gap-1.5"
                      >
                        <Icon name="camera" className="w-3.5 h-3.5" />
                        {t('chat.profileModal.scanQr')}
                      </button>
                    </div>
                  )}
                  {qrVerdict === 'match' && (
                    <p
                      role="status"
                      className="rounded-lg bg-emerald-500/15 text-emerald-800 dark:text-emerald-200 px-3 py-2 text-xs text-center font-medium"
                    >
                      {t('chat.profileModal.qrMatched')}
                    </p>
                  )}
                  {qrVerdict === 'mismatch' && (
                    <p
                      role="alert"
                      className="rounded-lg bg-red-500/15 text-red-800 dark:text-red-200 px-3 py-2 text-xs text-center font-medium"
                    >
                      {t('chat.profileModal.qrMismatch')}
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          {websiteOk && (
            <a
              href={website}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full flex items-center gap-2 px-3 py-2 rounded-lg bg-gray-50 dark:bg-amoled-elevated hover:bg-gray-100 dark:hover:bg-amoled-muted transition-colors"
            >
              <span className="text-gray-400 dark:text-gray-600 shrink-0"><Icon name="link" className="w-4 h-4" /></span>
              <span className="text-xs text-primary dark:text-purple-300 truncate flex-1">{website}</span>
            </a>
          )}
          {lud16 && (
            <div className="w-full flex items-center gap-2 px-3 py-2 rounded-lg bg-gray-50 dark:bg-amoled-elevated">
              <span className="text-amber-500 shrink-0"><Icon name="bolt" className="w-4 h-4" /></span>
              <span className="text-xs font-mono text-gray-600 dark:text-gray-300 truncate flex-1">{lud16}</span>
            </div>
          )}
        </div>

        {!isSelf && (
          <div className="w-full flex gap-2 pt-1">
            <button
              onClick={openChat}
              className="flex-1 py-2 rounded-xl bg-gradient-to-br from-primary to-primary-light text-white dark:from-purple-500 dark:to-purple-400 dark:text-amoled-bg text-sm font-medium hover:brightness-110 transition"
            >
              {t('chat.profileModal.openChat')}
            </button>
            <button
              onClick={toggleContact}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gray-100 dark:bg-amoled-muted text-gray-700 dark:text-gray-300 text-sm font-medium hover:bg-gray-200 dark:hover:bg-amoled-border transition-colors"
              title={isContact ? t('chat.contact.remove') : t('chat.contact.save')}
            >
              <Icon name="star" className={`w-4 h-4 ${isContact ? 'fill-current text-amber-400' : ''}`} />
              {isContact ? t('chat.profileModal.inContacts') : t('chat.action.save')}
            </button>
          </div>
        )}
      </div>
    </Modal>
  )
}
