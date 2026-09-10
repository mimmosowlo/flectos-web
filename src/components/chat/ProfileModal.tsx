import { useEffect, useState } from 'react'
import { nip19 } from 'nostr-tools'
import { Modal } from '../ui/Modal'
import { Avatar } from '../ui/Avatar'
import { Icon } from '../ui/Icon'
import { useProfile } from '../../hooks/useProfile'
import { getProfileMeta, type ProfileMeta } from '../../lib/nostr/profilePublish'
import { resolveDisplayName } from '../../lib/displayName'
import { safetyNumber } from '../../lib/nostr/safetyNumber'
import { descriviCambio } from '../../lib/nostr/profileChange'
import { useIdentityChangeStore } from '../../store/identityChangeStore'
import { copyText } from '../../lib/clipboard'
import { useAuthStore } from '../../store/authStore'
import { useNicknameStore } from '../../store/nicknameStore'
import { useContactsStore } from '../../store/contactsStore'
import { pushContactList } from '../../lib/nostr/nip51Contacts'
import type { NostrClient } from '../../lib/nostr/client'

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
  const publicKey = useAuthStore((s) => s.publicKey)
  const loginMethod = useAuthStore((s) => s.loginMethod)
  const cached = useProfile(pubkey, nostrClient) // nome, picture, nip05, nip05Verified
  const getNickname = useNicknameStore((s) => s.getNickname)
  const contactsByOwner = useContactsStore((s) => s.contacts)
  const addContact = useContactsStore((s) => s.addContact)
  const removeContact = useContactsStore((s) => s.removeContact)

  const [meta, setMeta] = useState<ProfileMeta | null>(null)
  const [copied, setCopied] = useState(false)
  const [improntaCopiata, setImprontaCopiata] = useState(false)

  const isSelf = pubkey === publicKey
  const isContact = publicKey ? (contactsByOwner[publicKey] ?? []).includes(pubkey) : false
  const npub = nip19.npubEncode(pubkey)
  // null se una delle due chiavi manca (non ancora loggati): meglio non
  // mostrare nulla che un'impronta che l'utente confronterebbe in buona fede.
  const impronta = publicKey ? safetyNumber(publicKey, pubkey) : null
  const cambio = useIdentityChangeStore((s) => s.pending[pubkey]) ?? null
  const riconosci = useIdentityChangeStore((s) => s.riconosci)
  const name = resolveDisplayName(getNickname(pubkey), cached, pubkey)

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

  return (
    <Modal onClose={onClose} title="Profilo" maxWidth="max-w-sm">
      <div className="p-5 flex flex-col items-center text-center gap-3">
        <Avatar pubkey={pubkey} picture={cached?.picture} name={cached?.display_name ?? cached?.name} size="lg" />

        <div className="min-w-0 w-full">
          <p className="text-base font-semibold text-gray-900 dark:text-gray-100 truncate">
            {name}{isSelf && <span className="text-gray-400 dark:text-gray-500 font-normal"> (tu)</span>}
          </p>
          {cached?.nip05 && (
            <p className="text-xs mt-0.5 flex items-center justify-center gap-1">
              <span className={
                cached.nip05Verified === true ? 'text-emerald-600 dark:text-emerald-400'
                  : cached.nip05Verified === false ? 'text-gray-400 dark:text-gray-600 line-through'
                  : 'text-gray-500 dark:text-gray-400'
              }>
                {cached.nip05.replace(/^_@/, '')}
              </span>
              {cached.nip05Verified === true && <span className="text-emerald-600 dark:text-emerald-400 inline-flex" aria-label="verificato"><Icon name="check" className="w-3.5 h-3.5" /></span>}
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
            title="Copia npub"
          >
            <span className="text-xs text-gray-400 dark:text-gray-600 shrink-0">npub</span>
            <span className="text-xs font-mono text-gray-600 dark:text-gray-300 truncate flex-1">{npub}</span>
            <span className="text-xs text-primary shrink-0 inline-flex items-center gap-1">{copied ? <><Icon name="check" className="w-3.5 h-3.5" /> copiato</> : 'copia'}</span>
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
                Puo' essere semplicemente che abbia aggiornato il profilo. Ma questi
                dati li puo' cambiare anche un relay: se hai dubbi, confronta il
                numero di sicurezza qui sotto prima di continuare.
              </p>
              <button
                type="button"
                onClick={() => riconosci(pubkey)}
                className="text-xs text-amber-800 dark:text-amber-300 underline"
              >
                Ho capito, non mostrarlo piu'
              </button>
            </div>
          )}

          {impronta && (
            <div className="w-full px-3 py-2 rounded-lg bg-gray-50 dark:bg-amoled-elevated space-y-1">
              <div className="flex items-center gap-2">
                <span className="text-xs text-gray-400 dark:text-gray-600 shrink-0">sicurezza</span>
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
                  className="text-xs text-primary shrink-0 inline-flex items-center gap-1"
                  title="Copia il numero di sicurezza"
                >
                  {improntaCopiata ? <><Icon name="check" className="w-3.5 h-3.5" /> copiato</> : 'copia'}
                </button>
              </div>
              <p className="text-[11px] leading-snug text-gray-400 dark:text-gray-600">
                {isSelf
                  ? 'Ogni conversazione ha un numero diverso: confrontalo con chi ti scrive, non con te stesso.'
                  : 'Leggetelo a voce o confrontatelo di persona: se combacia, state usando le chiavi giuste. Se no, uno dei due sta parlando con qualcun altro.'}
              </p>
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
              <span className="text-xs text-primary truncate flex-1">{website}</span>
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
              className="flex-1 py-2 rounded-xl bg-gradient-to-br from-primary-light to-purple-500 text-white dark:text-amoled-bg text-sm font-medium hover:brightness-110 transition"
            >
              Apri chat
            </button>
            <button
              onClick={toggleContact}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gray-100 dark:bg-amoled-muted text-gray-700 dark:text-gray-300 text-sm font-medium hover:bg-gray-200 dark:hover:bg-amoled-border transition-colors"
              title={isContact ? 'Rimuovi dalla rubrica' : 'Salva in rubrica'}
            >
              <Icon name="star" className={`w-4 h-4 ${isContact ? 'fill-current text-amber-400' : ''}`} />
              {isContact ? 'In rubrica' : 'Salva'}
            </button>
          </div>
        )}
      </div>
    </Modal>
  )
}
