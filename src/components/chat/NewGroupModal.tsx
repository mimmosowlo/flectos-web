import { useState } from 'react'
import { nip19 } from 'nostr-tools'
import { useAuthStore } from '../../store/authStore'
import { useGroupStore } from '../../store/groupStore'
import { upsertGroup, upsertGroupMembers, upsertGroupKey } from '../../lib/db/database'
import { generateGroupKey } from '../../lib/nostr/nip17Group'
import { createGiftWrapsAny } from '../../lib/nostr/nip17'
import type { NostrClient } from '../../lib/nostr/client'
import type { GroupType, GroupAccess } from '../../types/nostr'

interface Props {
  onClose: () => void
  onCreated: (groupId: string) => void
  nostrClient: NostrClient | null
}

export function NewGroupModal({ onClose, onCreated, nostrClient }: Props) {
  const { publicKey, loginMethod } = useAuthStore()
  const { addGroup, setGroupKey } = useGroupStore()
  const [name, setName] = useState('')
  const [npubInput, setNpubInput] = useState('')
  const [members, setMembers] = useState<string[]>([])
  const [npubError, setNpubError] = useState('')
  const [groupType, setGroupType] = useState<GroupType>('small')
  const [access, setAccess] = useState<GroupAccess>('closed')
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState('')

  const addMember = () => {
    const val = npubInput.trim()
    if (!val) return
    try {
      let pubkey = val
      if (val.startsWith('npub1')) {
        const d = nip19.decode(val)
        if (d.type !== 'npub') throw new Error()
        pubkey = d.data as string
      }
      if (!/^[0-9a-f]{64}$/.test(pubkey)) throw new Error()
      if (pubkey === publicKey) { setNpubError('Non puoi aggiungere te stesso.'); return }
      if (members.includes(pubkey)) { setNpubError('Già aggiunto.'); return }
      setMembers(prev => [...prev, pubkey])
      setNpubInput('')
      setNpubError('')
    } catch {
      setNpubError('npub o pubkey hex non valida.')
    }
  }

  const removeMember = (pk: string) => setMembers(prev => prev.filter(m => m !== pk))

  const handleCreate = async () => {
    if (!publicKey || !name.trim() || members.length === 0) return
    setCreating(true)
    setCreateError('')
    try {
      const groupId = crypto.randomUUID()
      const now = Math.floor(Date.now() / 1000)
      const allMembers = [...members, publicKey]

      // Persiste il gruppo in DB e store
      const group = {
        groupId, name: name.trim(), groupType, access,
        myRole: 'admin' as const,
        createdAt: now, lastMessageAt: now, unreadCount: 0,
        members: allMembers.map(pk => ({
          pubkey: pk,
          role: pk === publicKey ? 'admin' as const : 'member' as const
        }))
      }
      await upsertGroup({ ...group })
      await upsertGroupMembers(allMembers.map(pk => ({
        groupId, pubkey: pk,
        role: pk === publicKey ? 'admin' : 'member',
        addedAt: now
      })))
      addGroup(group)

      if (groupType === 'large') {
        // Genera group key e distribuiscila via NIP-17 gift wrap
        const keyHex = generateGroupKey()
        const keyRecord = { groupId, keyVersion: 1, keyHex }
        await upsertGroupKey(keyRecord)
        setGroupKey(keyRecord)

        if (nostrClient) {
          const keyPayload = JSON.stringify({ type: 'group_key', groupId, keyHex, keyVersion: 1 })
          for (const recipient of members) {
            const { toRecipient, toSelf } = await createGiftWrapsAny(
              keyPayload, publicKey, recipient, loginMethod ?? 'generated'
            )
            await nostrClient.publish(toRecipient)
            await nostrClient.publish(toSelf)
          }
        }
      } else {
        // Tipo A: notifica invito via NIP-17 gift wrap
        if (nostrClient) {
          const payload = JSON.stringify({ type: 'group_invite', groupId, groupName: name.trim() })
          for (const recipient of members) {
            const { toRecipient } = await createGiftWrapsAny(
              payload, publicKey, recipient, loginMethod ?? 'generated'
            )
            await nostrClient.publish(toRecipient)
          }
        }
      }

      onCreated(groupId)
    } catch (e) {
      setCreateError(e instanceof Error ? e.message : 'Creazione fallita')
    } finally {
      setCreating(false)
    }
  }

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4" onClick={onClose}>
      <div
        className="bg-white dark:bg-amoled-surface rounded-2xl shadow-xl w-full max-w-sm p-5 space-y-4"
        onClick={e => e.stopPropagation()}
      >
        <h3 className="text-base font-semibold text-gray-900 dark:text-gray-100">Crea gruppo</h3>

        {/* Nome */}
        <input
          type="text"
          placeholder="Nome del gruppo"
          value={name}
          onChange={e => setName(e.target.value)}
          className="w-full px-3 py-2.5 border border-gray-200 dark:border-amoled-border rounded-xl text-sm bg-white dark:bg-amoled-elevated text-gray-900 dark:text-gray-100 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-primary"
          autoFocus
        />

        {/* Tipo */}
        <div className="space-y-1">
          <p className="text-xs font-medium text-gray-500 dark:text-gray-400">Tipo</p>
          <div className="flex gap-2">
            {(['small', 'large'] as GroupType[]).map(t => (
              <button
                key={t}
                onClick={() => setGroupType(t)}
                className={`flex-1 py-2 text-xs rounded-xl border transition-colors font-medium ${
                  groupType === t
                    ? 'border-purple-500 bg-purple-50 dark:bg-purple-950/40 text-purple-700 dark:text-purple-300'
                    : 'border-gray-200 dark:border-amoled-border text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-amoled-elevated'
                }`}
              >
                {t === 'small' ? '👥 Piccolo (≤10)' : '🔑 Grande (>10)'}
              </button>
            ))}
          </div>
        </div>

        {/* Accesso */}
        <div className="space-y-1">
          <p className="text-xs font-medium text-gray-500 dark:text-gray-400">Accesso</p>
          <div className="flex gap-2">
            {(['closed', 'open'] as GroupAccess[]).map(a => (
              <button
                key={a}
                onClick={() => setAccess(a)}
                className={`flex-1 py-2 text-xs rounded-xl border transition-colors font-medium ${
                  access === a
                    ? 'border-purple-500 bg-purple-50 dark:bg-purple-950/40 text-purple-700 dark:text-purple-300'
                    : 'border-gray-200 dark:border-amoled-border text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-amoled-elevated'
                }`}
              >
                {a === 'closed' ? '🔒 Chiuso' : '🔓 Aperto'}
              </button>
            ))}
          </div>
        </div>

        {/* Aggiunta membri */}
        <div className="space-y-2">
          <p className="text-xs font-medium text-gray-500 dark:text-gray-400">Membri ({members.length})</p>
          <div className="flex gap-2">
            <input
              type="text"
              placeholder="npub1… o pubkey hex"
              value={npubInput}
              onChange={e => { setNpubInput(e.target.value); setNpubError('') }}
              onKeyDown={e => e.key === 'Enter' && addMember()}
              className="flex-1 px-3 py-2 border border-gray-200 dark:border-amoled-border rounded-xl text-xs bg-white dark:bg-amoled-elevated text-gray-900 dark:text-gray-100 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-primary"
            />
            <button
              onClick={addMember}
              className="px-3 py-2 bg-purple-600 text-white text-xs rounded-xl hover:bg-purple-700 transition-colors font-medium"
            >
              +
            </button>
          </div>
          {npubError && <p className="text-xs text-red-500">{npubError}</p>}
          {members.length > 0 && (
            <ul className="space-y-1 max-h-28 overflow-y-auto">
              {members.map(pk => (
                <li key={pk} className="flex items-center justify-between py-1 px-2 bg-gray-50 dark:bg-amoled-elevated rounded-lg">
                  <span className="text-xs font-mono text-gray-600 dark:text-gray-300 truncate">{pk.slice(0, 12)}…</span>
                  <button onClick={() => removeMember(pk)} className="text-gray-400 hover:text-red-500 text-xs ml-2">✕</button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {createError && <p className="text-xs text-red-500">{createError}</p>}

        {/* Azioni */}
        <div className="flex gap-2 pt-1">
          <button
            onClick={onClose}
            className="flex-1 py-2.5 rounded-xl border border-gray-200 dark:border-amoled-border text-sm text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-amoled-elevated transition-colors"
          >
            Annulla
          </button>
          <button
            onClick={handleCreate}
            disabled={creating || !name.trim() || members.length === 0}
            className="flex-1 py-2.5 rounded-xl bg-purple-600 text-white text-sm font-medium hover:bg-purple-700 transition-colors disabled:opacity-50"
          >
            {creating ? (
              <span className="flex items-center justify-center gap-2">
                <span className="w-3 h-3 border-2 border-white border-t-transparent rounded-full animate-spin" />
                Creazione…
              </span>
            ) : 'Crea'}
          </button>
        </div>
      </div>
    </div>
  )
}
