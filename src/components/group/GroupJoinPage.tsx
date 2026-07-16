import { useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useAuthStore } from '../../store/authStore'
import { useGroupStore } from '../../store/groupStore'
import { useLeftGroupsStore } from '../../store/leftGroupsStore'
import { useRelayStore } from '../../store/relayStore'
import { upsertGroup, upsertGroupMembers, upsertGroupKey, getGroupById } from '../../lib/db/database'
import { NostrClient } from '../../lib/nostr/client'
import { createGiftWrapsAny } from '../../lib/nostr/nip17'
import { getSigner, isRemoteLogin } from '../../lib/nostr/remoteSigner'
import logoSvg from '../../assets/logo.svg'
import { Icon } from '../ui/Icon'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const HEX64_RE = /^[0-9a-f]{64}$/

type Phase = 'idle' | 'processing' | 'done' | 'error'

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex h-[100dvh] items-center justify-center bg-gray-50 dark:bg-amoled-bg p-6">
      <div className="bg-white dark:bg-amoled-surface rounded-2xl shadow-xl w-full max-w-sm p-6 text-center space-y-4">
        {children}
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

export function GroupJoinPage() {
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const { isAuthenticated, publicKey, loginMethod, hasKey } = useAuthStore()
  const relays = useRelayStore(s => s.relays)
  const { addGroup, setGroupKey } = useGroupStore()
  const [phase, setPhase] = useState<Phase>('idle')
  const [message, setMessage] = useState('')
  const processingRef = useRef(false)

  const groupId = searchParams.get('id') ?? ''
  const keyHex = searchParams.get('key')
  const adminPubkey = searchParams.get('admin')
  const groupName = searchParams.get('name') ?? groupId.slice(0, 8)

  const isValidGroupId = UUID_RE.test(groupId)

  useEffect(() => {
    if (!isValidGroupId) {
      setPhase('error')
      setMessage('Link non valido: ID gruppo mancante o malformato.')
      return
    }

    if (!isAuthenticated) {
      // Salva i parametri per dopo il login
      sessionStorage.setItem('pendingGroupJoin', JSON.stringify({
        groupId, keyHex: keyHex ?? null, adminPubkey: adminPubkey ?? null, groupName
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
        if (keyHex && HEX64_RE.test(keyHex)) {
          // Gruppo aperto Tipo B: aderisci con la chiave nel link
          const existing = await getGroupById(groupId)
          if (!existing) {
            const now = Math.floor(Date.now() / 1000)
            const groupRecord = {
              groupId, name: groupName,
              groupType: 'large' as const, access: 'open' as const,
              myRole: 'member' as const,
              createdAt: now, lastMessageAt: now, unreadCount: 0
            }
            await upsertGroup(groupRecord)
            await upsertGroupMembers([{ groupId, pubkey: publicKey, role: 'member', addedAt: now }])
            const keyRecord = { groupId, keyVersion: 1, keyHex }
            await upsertGroupKey(keyRecord)
            addGroup({ ...groupRecord, members: [{ pubkey: publicKey, role: 'member' }] })
            setGroupKey(keyRecord)
          }
          sessionStorage.setItem('pendingOpenGroup', groupId)
          setPhase('done')
          setMessage(`Hai aderito al gruppo "${groupName}"! Reindirizzamento…`)
          setTimeout(() => navigate('/', { replace: true }), 1000)
          return
        }

        if (adminPubkey && HEX64_RE.test(adminPubkey)) {
          // Gruppo chiuso: invia join_request DM all'admin
          const payload = JSON.stringify({ type: 'join_request', groupId, groupName })
          const { toRecipient } = await createGiftWrapsAny(
            payload, publicKey, adminPubkey, loginMethod ?? 'generated'
          )
          const client = new NostrClient(relays)
          if (hasKey) client.setWorkerAuth()
          else if (isRemoteLogin(loginMethod ?? 'generated')) client.enableRemoteAuth(getSigner(loginMethod ?? 'generated'), loginMethod === 'nip46' ? 'nip46' : 'nip07')
          await client.publish(toRecipient)
          client.close()
          setPhase('done')
          setMessage(`Richiesta inviata! L'admin del gruppo riceverà una notifica e potrà aggiungerti.`)
          return
        }

        setPhase('error')
        setMessage('Link incompleto: manca la chiave di accesso o il contatto admin.')
      } catch (e) {
        setPhase('error')
        setMessage(e instanceof Error ? e.message : 'Errore durante l\'adesione al gruppo.')
      }
    }

    handleJoin()
  }, [isAuthenticated, hasKey]) // eslint-disable-line

  if (!isValidGroupId || phase === 'error') {
    return (
      <Shell>
        <img src={logoSvg} alt="Flectos" className="w-10 h-10 mx-auto" />
        <p className="text-sm text-red-600 dark:text-red-400">{message || 'Link non valido.'}</p>
        <button
          onClick={() => navigate(isAuthenticated ? '/' : '/login', { replace: true })}
          className="w-full py-2 bg-gray-100 dark:bg-amoled-elevated text-gray-700 dark:text-gray-300 rounded-xl text-sm hover:bg-gray-200 dark:hover:bg-amoled-muted transition-colors"
        >
          {isAuthenticated ? 'Torna all\'app' : 'Accedi'}
        </button>
      </Shell>
    )
  }

  if (!isAuthenticated) {
    return (
      <Shell>
        <GroupAvatar name={groupName} />
        <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
          Invito al gruppo
        </h2>
        <p className="text-sm text-gray-500 dark:text-gray-400">
          Sei stato invitato a unirsi a{' '}
          <span className="font-medium text-gray-900 dark:text-gray-100">"{groupName}"</span>.
          Effettua il login per continuare.
        </p>
        <button
          onClick={() => navigate('/login')}
          className="w-full py-2.5 bg-purple-600 text-white rounded-xl text-sm font-medium hover:bg-purple-700 transition-colors"
        >
          Accedi a Flectos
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
        <p className="text-sm text-gray-700 dark:text-gray-300">{message}</p>
        <button
          onClick={() => navigate('/', { replace: true })}
          className="w-full py-2 bg-purple-600 text-white rounded-xl text-sm font-medium hover:bg-purple-700 transition-colors"
        >
          Apri Flectos
        </button>
      </Shell>
    )
  }

  // idle / processing
  return (
    <Shell>
      <GroupAvatar name={groupName} />
      <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">{groupName}</h2>
      <div className="flex items-center justify-center gap-2 text-sm text-gray-500 dark:text-gray-400">
        <div className="w-4 h-4 border-2 border-purple-600 border-t-transparent rounded-full animate-spin" />
        <span>{phase === 'processing' ? 'Adesione in corso…' : 'Elaborazione invito…'}</span>
      </div>
    </Shell>
  )
}
