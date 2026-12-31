import { useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { useAuthStore } from '../../store/authStore'
import { useLeftGroupsStore } from '../../store/leftGroupsStore'
import { useRelayStore } from '../../store/relayStore'
import { NostrClient } from '../../lib/nostr/client'
import { createGiftWrapsAny } from '../../lib/nostr/nip17'
import { getSigner, isRemoteLogin } from '../../lib/nostr/remoteSigner'
import brandIcon from '../../assets/brand-icon.webp'
import { Icon } from '../ui/Icon'
import { LocaleSwitcher } from '../ui/LocaleSwitcher'
import { RestoreKeyBanner } from '../auth/RestoreKeyBanner'
import { useTranslation, type TranslationKey } from '../../i18n'
import { Trans } from '../../i18n/Trans'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const HEX64_RE = /^[0-9a-f]{64}$/

type Phase = 'idle' | 'processing' | 'done' | 'error'

// Guscio della route pubblica /group/join. Come nelle altre route pubbliche il
// selettore di lingua sta in alto a destra, fuori dalla scheda: chi arriva da
// un invito in inglese deve poter passare all’italiano senza tornare indietro.
function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="h-full overflow-y-auto bg-gray-50 dark:bg-amoled-bg p-6">
      <div className="w-full max-w-sm mx-auto flex items-center justify-end pb-3">
        <LocaleSwitcher />
      </div>
      <div className="flex justify-center">
        <div className="bg-white dark:bg-amoled-surface rounded-2xl shadow-xl w-full max-w-sm p-6 text-center space-y-4">
          {children}
        </div>
      </div>
    </div>
  )
}

function GroupAvatar({ name }: { name: string }) {
  return (
    <div className="w-14 h-14 rounded-full bg-purple-600 flex items-center justify-center mx-auto">
      <span className="text-white text-2xl font-bold">{name.charAt(0).toUpperCase()}</span>
    </div>
  )
}

// Come disegnare il tratto marcato `[[...]]` di `Trans`: il nome del gruppo
// citato nella frase, in evidenza come prima ma senza spezzare la frase in tre
// stringhe concatenate.
function Corsivo({ children }: { children: React.ReactNode }) {
  return <span className="font-medium text-gray-900 dark:text-gray-100">{children}</span>
}

// Esito dell’adesione: si tiene in stato la CHIAVE (o il messaggio che arriva
// già formato da un errore), non la frase composta. Una frase composta dentro
// un `useEffect` resta congelata nella lingua di quando è stata calcolata:
// cambiando lingua a schermo non si aggiornerebbe. Così invece il testo si
// compone al render, e l’effetto non ha bisogno della lingua fra le dipendenze.
type Esito =
  | { key: TranslationKey; vars?: Record<string, string | number> }
  | { raw: string }

export function GroupJoinPage() {
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const { t } = useTranslation()
  const { isAuthenticated, publicKey, loginMethod, hasKey } = useAuthStore()
  const relays = useRelayStore(s => s.relays)
  const [phase, setPhase] = useState<Phase>('idle')
  const [esito, setEsito] = useState<Esito | null>(null)
  const processingRef = useRef(false)

  const groupId = searchParams.get('id') ?? ''
  const adminPubkey = searchParams.get('admin')
  const groupName = searchParams.get('name') ?? groupId.slice(0, 8)
  // I vecchi link portavano la chiave del gruppo nell'URL (`&key=`). Non viene
  // più né emessa né ACCETTATA: installare una chiave simmetrica scelta da chi
  // ha scritto il link, senza passare da evaluateIncomingGroupKey e senza un
  // consenso esplicito, significa che chiunque può iscriverti a un "gruppo"
  // di cui possiede la chiave, e legge in chiaro tutto ciò che ci scrivi.
  // Il flusso sostitutivo esiste già ed è quello sotto: join_request → l'admin
  // approva → la chiave arriva dentro un gift wrap.
  const legacyKeyLink = searchParams.get('key') !== null

  const isValidGroupId = UUID_RE.test(groupId)

  useEffect(() => {
    if (!isValidGroupId) {
      setPhase('error')
      setEsito({ key: 'groupJoin.error.invalidLink' })
      return
    }

    if (!isAuthenticated) {
      // Salva i parametri per dopo il login. La chiave NON viene messa qui:
      // finirebbe in sessionStorage in chiaro e sarebbe comunque inutilizzabile
      // (vedi legacyKeyLink).
      sessionStorage.setItem('pendingGroupJoin', JSON.stringify({
        groupId, adminPubkey: adminPubkey ?? null, groupName
      }))
      return
    }

    if (!isRemoteLogin(loginMethod ?? 'generated') && !hasKey) return // attende il worker

    if (processingRef.current) return
    processingRef.current = true

    const handleJoin = async () => {
      if (!publicKey) return
      // Re-join esplicito: azzera l'eventuale tombstone di "uscita" così l'invito
      // torna a essere accettato (vedi leftGroupsStore).
      useLeftGroupsStore.getState().clearLeft(publicKey, groupId)
      setPhase('processing')

      try {
        if (adminPubkey && HEX64_RE.test(adminPubkey)) {
          // Gruppo chiuso: invia join_request DM all'admin
          const payload = JSON.stringify({ type: 'join_request', groupId, groupName })
          const { toRecipient } = await createGiftWrapsAny(
            payload, publicKey, adminPubkey, loginMethod ?? 'generated'
          )
          const client = new NostrClient(relays)
          if (hasKey) client.setWorkerAuth()
          else if (isRemoteLogin(loginMethod ?? 'generated')) client.enableRemoteAuth(getSigner(loginMethod ?? 'generated'))
          await client.publish(toRecipient)
          client.close()
          setPhase('done')
          setEsito({ key: 'groupJoin.error.requestSent' })
          return
        }

        setPhase('error')
        setEsito({
          key: legacyKeyLink ? 'groupJoin.error.legacy' : 'groupJoin.error.noAdmin',
        })
      } catch (e) {
        // Un errore della rete o del firmatario è già un messaggio leggibile:
        // si mostra così com’è. Il testo di ripiego è nostro e si traduce.
        setPhase('error')
        setEsito(e instanceof Error ? { raw: e.message } : { key: 'groupJoin.error.joinFailed' })
      }
    }

    handleJoin()
  }, [isAuthenticated, hasKey]) // eslint-disable-line

  // Il testo dell’esito si compone qui, al render: è ciò che lo fa seguire il
  // cambio di lingua.
  const messaggio = esito
    ? 'raw' in esito
      ? esito.raw
      : t(esito.key, esito.vars)
    : ''

  if (!isValidGroupId || phase === 'error') {
    return (
      <Shell>
        <img src={brandIcon} alt="Flectos" className="w-10 h-10 mx-auto rounded-xl ring-1 ring-purple-500/25" />
        <p className="text-sm text-red-600 dark:text-red-400">
          {messaggio || t('groupJoin.error.invalidLinkShort')}
        </p>
        <button
          onClick={() => navigate(isAuthenticated ? '/' : '/login', { replace: true })}
          className="w-full py-2 touch:min-h-11 bg-gray-100 dark:bg-amoled-elevated text-gray-700 dark:text-gray-300 rounded-xl text-sm hover:bg-gray-200 dark:hover:bg-amoled-muted transition-colors"
        >
          {isAuthenticated ? t('groupJoin.backToApp') : t('groupJoin.signInShort')}
        </button>
      </Shell>
    )
  }

  if (!isAuthenticated) {
    return (
      <Shell>
        <GroupAvatar name={groupName} />
        <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
          {t('groupJoin.title')}
        </h2>
        <p className="text-sm text-gray-500 dark:text-gray-400">
          {/* Il nome del gruppo è citato fra virgolette: caporali in italiano,
              virgolette curve in inglese. Il testo fra `[[...]]` è quello che
              il traduttore può spostare, virgolette comprese. */}
          <Trans k="groupJoin.invited" vars={{ groupName }} code={Corsivo} />
        </p>
        <button
          onClick={() => navigate('/login')}
          className="w-full py-2.5 touch:min-h-11 bg-purple-600 text-white rounded-xl text-sm font-medium hover:bg-purple-700 transition-colors"
        >
          {t('groupJoin.signIn')}
        </button>
      </Shell>
    )
  }

  if (phase === 'done') {
    return (
      <Shell>
        <div className="w-14 h-14 rounded-full bg-green-100 dark:bg-green-900/30 flex items-center justify-center mx-auto">
          <span className="text-green-600 dark:text-green-400"><Icon name="check" className="w-7 h-7" /></span>
        </div>
        <p className="text-sm text-gray-700 dark:text-gray-300">{messaggio}</p>
        <button
          onClick={() => navigate('/', { replace: true })}
          className="w-full py-2 touch:min-h-11 bg-purple-600 text-white rounded-xl text-sm font-medium hover:bg-purple-700 transition-colors"
        >
          {t('groupJoin.open')}
        </button>
      </Shell>
    )
  }

  // idle / processing
  if (isAuthenticated && !isRemoteLogin(loginMethod ?? 'generated') && !hasKey) {
    return (
      <Shell>
        <GroupAvatar name={groupName} />
        <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">{groupName}</h2>
        <RestoreKeyBanner />
      </Shell>
    )
  }

  return (
    <Shell>
      <GroupAvatar name={groupName} />
      <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">{groupName}</h2>
      <div className="flex items-center justify-center gap-2 text-sm text-gray-500 dark:text-gray-400">
        <div className="w-4 h-4 border-2 border-purple-600 border-t-transparent rounded-full animate-spin" />
        <span>{phase === 'processing' ? t('groupJoin.processing') : t('groupJoin.elaborating')}</span>
      </div>
    </Shell>
  )
}
