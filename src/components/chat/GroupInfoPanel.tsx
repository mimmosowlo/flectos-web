import { useState } from 'react'
import { nip19 } from 'nostr-tools'
import { useGroupStore } from '../../store/groupStore'
import { useAuthStore } from '../../store/authStore'
import { useProfileStore } from '../../store/profileStore'
import { Avatar } from '../ui/Avatar'
import { deleteGroup } from '../../lib/db/database'
import {
  addMember as addMemberService,
  removeMember as removeMemberService,
  rotateGroupKey as rotateGroupKeyService,
  generateInviteLink
} from '../../lib/nostr/groupService'
import type { NostrClient } from '../../lib/nostr/client'
import type { GroupMember } from '../../types/nostr'

interface Props {
  groupId: string
  onClose: () => void
  nostrClient: NostrClient | null
}

export function GroupInfoPanel({ groupId, onClose, nostrClient }: Props) {
  const { groups, activeGroup, setActiveGroup, deleteGroup: deleteGroupStore, updateGroup, groupKeys, setGroupKey, joinRequests, removeJoinRequest } = useGroupStore()
  const { publicKey, loginMethod } = useAuthStore()
  const { getProfile } = useProfileStore()

  const [confirmLeave, setConfirmLeave] = useState(false)
  const [addInput, setAddInput] = useState('')
  const [addError, setAddError] = useState('')
  const [adding, setAdding] = useState(false)
  const [removingPubkey, setRemovingPubkey] = useState<string | null>(null)
  const [rotating, setRotating] = useState(false)
  const [copied, setCopied] = useState(false)

  const group = groups.find(g => g.groupId === groupId)
  const groupKey = groupKeys[groupId]
  const pendingRequests = joinRequests[groupId] ?? []

  if (!group) return null

  const isAdmin = group.myRole === 'admin'

  const handleLeave = async () => {
    await deleteGroup(groupId)
    deleteGroupStore(groupId)
    if (activeGroup === groupId) setActiveGroup(null)
    onClose()
  }

  const copyInviteLink = () => {
    const url = generateInviteLink(group, groupKey)
    navigator.clipboard.writeText(url)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  const handleAddMember = async (pubkeyOverride?: string) => {
    if (!publicKey) return
    let newPubkey: string
    if (pubkeyOverride) {
      newPubkey = pubkeyOverride
    } else {
      const val = addInput.trim()
      if (!val) return
      try {
        if (val.startsWith('npub1')) {
          const d = nip19.decode(val)
          if (d.type !== 'npub') throw new Error()
          newPubkey = d.data as string
        } else {
          newPubkey = val
        }
        if (!/^[0-9a-f]{64}$/.test(newPubkey)) throw new Error()
        if (group.members.some(m => m.pubkey === newPubkey)) {
          setAddError('Già membro del gruppo.')
          return
        }
      } catch {
        setAddError('npub o pubkey hex non valida.')
        return
      }
    }
    setAdding(true)
    setAddError('')
    try {
      await addMemberService({
        group, newPubkey, publicKey,
        loginMethod: loginMethod ?? 'generated',
        nostrClient, currentGroupKey: groupKey
      })
      const newMember: GroupMember = { pubkey: newPubkey, role: 'member' }
      updateGroup({ groupId, members: [...group.members, newMember] })
      if (pubkeyOverride) {
        removeJoinRequest(groupId, pubkeyOverride)
      } else {
        setAddInput('')
      }
    } catch (e) {
      if (!pubkeyOverride) setAddError(e instanceof Error ? e.message : 'Aggiunta fallita')
    } finally {
      setAdding(false)
    }
  }

  const handleRemoveMember = async (pubkeyToRemove: string) => {
    if (!publicKey) return
    setRemovingPubkey(pubkeyToRemove)
    try {
      const newKey = await removeMemberService({
        group, pubkeyToRemove, publicKey,
        loginMethod: loginMethod ?? 'generated',
        nostrClient
      })
      updateGroup({ groupId, members: group.members.filter(m => m.pubkey !== pubkeyToRemove) })
      if (newKey) {
        setGroupKey(newKey)
        updateGroup({ groupId, keyVersion: newKey.keyVersion })
      }
    } finally {
      setRemovingPubkey(null)
    }
  }

  const handleRotateKey = async () => {
    if (!publicKey) return
    setRotating(true)
    try {
      const newKey = await rotateGroupKeyService({
        group, publicKey,
        loginMethod: loginMethod ?? 'generated',
        nostrClient
      })
      if (newKey) {
        setGroupKey(newKey)
        updateGroup({ groupId, keyVersion: newKey.keyVersion })
      }
    } finally {
      setRotating(false)
    }
  }

  return (
    <div
      className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4"
      onClick={onClose}
    >
      <div
        className="bg-white dark:bg-amoled-surface rounded-2xl shadow-xl w-full max-w-sm max-h-[85vh] flex flex-col overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center gap-3 px-4 py-3 border-b border-gray-100 dark:border-amoled-border shrink-0">
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 text-sm">✕</button>
          <h3 className="font-semibold text-gray-900 dark:text-gray-100 text-sm flex-1">Info gruppo</h3>
        </div>

        <div className="overflow-y-auto flex-1">
          {/* Avatar + nome */}
          <div className="flex flex-col items-center gap-2 py-5 px-4">
            {group.picture ? (
              <img src={group.picture} alt={group.name} className="w-16 h-16 rounded-full object-cover" />
            ) : (
              <div className="w-16 h-16 rounded-full bg-purple-600 flex items-center justify-center">
                <span className="text-white text-2xl font-bold">{group.name.charAt(0).toUpperCase()}</span>
              </div>
            )}
            <p className="font-semibold text-gray-900 dark:text-gray-100">{group.name}</p>
            <div className="flex gap-2 text-xs text-gray-400 flex-wrap justify-center">
              <span className="px-2 py-0.5 bg-gray-100 dark:bg-amoled-elevated rounded-full">
                {group.groupType === 'small' ? 'NIP-17 multi-recipient' : 'Chiave simmetrica'}
              </span>
              <span className="px-2 py-0.5 bg-gray-100 dark:bg-amoled-elevated rounded-full">
                {group.access === 'open' ? '🔓 Aperto' : '🔒 Chiuso'}
              </span>
              {group.keyVersion && (
                <span className="px-2 py-0.5 bg-gray-100 dark:bg-amoled-elevated rounded-full">
                  v{group.keyVersion}
                </span>
              )}
            </div>
          </div>

          {/* Link invito */}
          <div className="px-4 pb-3">
            <button
              onClick={copyInviteLink}
              className="w-full py-2 text-xs text-purple-600 dark:text-purple-400 border border-purple-200 dark:border-purple-800 rounded-xl hover:bg-purple-50 dark:hover:bg-purple-950/30 transition-colors"
            >
              {copied ? '✓ Link copiato!' : '📋 Copia link invito'}
            </button>
          </div>

          {/* Lista membri */}
          <div className="px-4 pb-2">
            <p className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-2">
              Membri ({group.members.length})
            </p>
            <ul className="space-y-0.5">
              {group.members.map(member => {
                const profile = getProfile(member.pubkey)
                const isSelf = member.pubkey === publicKey
                const displayName = profile?.display_name || profile?.name ||
                  nip19.npubEncode(member.pubkey).slice(0, 12) + '…'
                const isRemoving = removingPubkey === member.pubkey
                return (
                  <li key={member.pubkey} className="flex items-center gap-3 py-1.5">
                    <Avatar
                      pubkey={member.pubkey}
                      picture={profile?.picture}
                      name={profile?.display_name ?? profile?.name}
                      size="sm"
                    />
                    <div className="flex-1 min-w-0">
                      <p className="text-sm text-gray-900 dark:text-gray-100 truncate">
                        {displayName}
                        {isSelf && <span className="ml-1 text-[10px] text-gray-400">(tu)</span>}
                      </p>
                    </div>
                    {member.role === 'admin' && (
                      <span className="text-[10px] px-1.5 py-0.5 bg-purple-100 dark:bg-purple-900/40 text-purple-600 dark:text-purple-400 rounded-full font-medium">
                        admin
                      </span>
                    )}
                    {isAdmin && !isSelf && (
                      <button
                        onClick={() => handleRemoveMember(member.pubkey)}
                        disabled={isRemoving}
                        className="w-6 h-6 flex items-center justify-center rounded-full text-gray-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors disabled:opacity-40"
                        title="Rimuovi membro"
                      >
                        {isRemoving ? (
                          <span className="w-3 h-3 border-2 border-red-400 border-t-transparent rounded-full animate-spin" />
                        ) : '✕'}
                      </button>
                    )}
                  </li>
                )
              })}
            </ul>
          </div>

          {/* Richieste di accesso in attesa (solo admin) */}
          {isAdmin && pendingRequests.length > 0 && (
            <div className="px-4 pb-4">
              <p className="text-xs font-semibold text-amber-600 dark:text-amber-400 uppercase tracking-wider mb-2">
                Richieste in attesa ({pendingRequests.length})
              </p>
              <ul className="space-y-1">
                {pendingRequests.map(req => {
                  const profile = getProfile(req.pubkey)
                  const displayName = profile?.display_name || profile?.name ||
                    nip19.npubEncode(req.pubkey).slice(0, 12) + '…'
                  return (
                    <li key={req.pubkey} className="flex items-center gap-2 py-1.5">
                      <Avatar
                        pubkey={req.pubkey}
                        picture={profile?.picture}
                        name={profile?.display_name ?? profile?.name}
                        size="sm"
                      />
                      <span className="flex-1 text-sm text-gray-900 dark:text-gray-100 truncate min-w-0">
                        {displayName}
                      </span>
                      <button
                        onClick={() => handleAddMember(req.pubkey)}
                        disabled={adding}
                        className="px-2.5 py-1 text-xs bg-green-500 text-white rounded-lg hover:bg-green-600 transition-colors font-medium disabled:opacity-50 shrink-0"
                      >
                        Approva
                      </button>
                      <button
                        onClick={() => removeJoinRequest(groupId, req.pubkey)}
                        className="w-6 h-6 flex items-center justify-center rounded-full text-gray-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors shrink-0"
                        title="Rifiuta"
                      >
                        ✕
                      </button>
                    </li>
                  )
                })}
              </ul>
            </div>
          )}

          {/* Aggiungi membro (solo admin) */}
          {isAdmin && (
            <div className="px-4 pb-4">
              <p className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-2">
                Aggiungi membro
              </p>
              <div className="flex gap-2">
                <input
                  type="text"
                  placeholder="npub1… o pubkey hex"
                  value={addInput}
                  onChange={e => { setAddInput(e.target.value); setAddError('') }}
                  onKeyDown={e => e.key === 'Enter' && handleAddMember()}
                  className="flex-1 px-3 py-2 border border-gray-200 dark:border-amoled-border rounded-xl text-xs bg-white dark:bg-amoled-elevated text-gray-900 dark:text-gray-100 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-primary"
                />
                <button
                  onClick={() => handleAddMember()}
                  disabled={adding || !addInput.trim()}
                  className="px-3 py-2 bg-purple-600 text-white text-xs rounded-xl hover:bg-purple-700 transition-colors disabled:opacity-50 font-medium"
                >
                  {adding ? (
                    <span className="w-3 h-3 border-2 border-white border-t-transparent rounded-full animate-spin inline-block" />
                  ) : '+'}
                </button>
              </div>
              {addError && <p className="text-xs text-red-500 mt-1">{addError}</p>}
            </div>
          )}

          {/* Ruota chiave (solo admin + Tipo B) */}
          {isAdmin && group.groupType === 'large' && (
            <div className="px-4 pb-4">
              <button
                onClick={handleRotateKey}
                disabled={rotating}
                className="w-full py-2 text-xs text-amber-600 dark:text-amber-400 border border-amber-200 dark:border-amber-800/50 rounded-xl hover:bg-amber-50 dark:hover:bg-amber-950/20 transition-colors disabled:opacity-50"
              >
                {rotating ? (
                  <span className="flex items-center justify-center gap-2">
                    <span className="w-3 h-3 border-2 border-amber-400 border-t-transparent rounded-full animate-spin" />
                    Rotazione chiave…
                  </span>
                ) : '🔄 Ruota chiave'}
              </button>
              <p className="text-[10px] text-gray-400 dark:text-gray-600 mt-1 text-center">
                Genera una nuova chiave e la ridistribuisce ai membri
              </p>
            </div>
          )}
        </div>

        {/* Azioni footer */}
        <div className="px-4 py-3 border-t border-gray-100 dark:border-amoled-border shrink-0">
          {confirmLeave ? (
            <div className="space-y-2">
              <p className="text-xs text-gray-500 dark:text-gray-400">Vuoi uscire dal gruppo?</p>
              <div className="flex gap-2">
                <button
                  onClick={handleLeave}
                  className="flex-1 py-2 text-xs rounded-xl bg-red-500 text-white hover:bg-red-600 transition-colors font-medium"
                >
                  Esci
                </button>
                <button
                  onClick={() => setConfirmLeave(false)}
                  className="flex-1 py-2 text-xs rounded-xl bg-gray-100 dark:bg-amoled-elevated text-gray-600 dark:text-gray-300 hover:bg-gray-200 transition-colors"
                >
                  Annulla
                </button>
              </div>
            </div>
          ) : (
            <button
              onClick={() => setConfirmLeave(true)}
              className="w-full py-2 text-xs text-red-500 border border-red-200 dark:border-red-900/50 rounded-xl hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors"
            >
              Esci dal gruppo
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
