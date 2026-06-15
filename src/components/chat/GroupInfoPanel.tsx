import { useState } from 'react'
import { useGroupStore } from '../../store/groupStore'
import { useAuthStore } from '../../store/authStore'
import { useProfileStore } from '../../store/profileStore'
import { Avatar } from '../ui/Avatar'
import { deleteGroup } from '../../lib/db/database'
import { nip19 } from 'nostr-tools'

interface Props {
  groupId: string
  onClose: () => void
}

export function GroupInfoPanel({ groupId, onClose }: Props) {
  const { groups, activeGroup, setActiveGroup, deleteGroup: deleteGroupStore } = useGroupStore()
  const { publicKey } = useAuthStore()
  const { getProfile } = useProfileStore()
  const [confirmLeave, setConfirmLeave] = useState(false)

  const group = groups.find(g => g.groupId === groupId)
  if (!group) return null

  const handleLeave = async () => {
    await deleteGroup(groupId)
    deleteGroupStore(groupId)
    if (activeGroup === groupId) setActiveGroup(null)
    onClose()
  }

  const copyInviteLink = () => {
    const url = `${window.location.origin}/group/join?id=${groupId}` +
      (group.access === 'open' && group.keyVersion ? `&key=PLACEHOLDER` : '')
    navigator.clipboard.writeText(url)
  }

  return (
    <div
      className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4"
      onClick={onClose}
    >
      <div
        className="bg-white dark:bg-amoled-surface rounded-2xl shadow-xl w-full max-w-sm max-h-[80vh] flex flex-col overflow-hidden"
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
            <div className="flex gap-2 text-xs text-gray-400">
              <span className="px-2 py-0.5 bg-gray-100 dark:bg-amoled-elevated rounded-full">
                {group.groupType === 'small' ? 'NIP-17 multi-recipient' : 'Chiave simmetrica'}
              </span>
              <span className="px-2 py-0.5 bg-gray-100 dark:bg-amoled-elevated rounded-full">
                {group.access === 'open' ? '🔓 Aperto' : '🔒 Chiuso'}
              </span>
            </div>
          </div>

          {/* Link invito */}
          <div className="px-4 pb-3">
            <button
              onClick={copyInviteLink}
              className="w-full py-2 text-xs text-purple-600 dark:text-purple-400 border border-purple-200 dark:border-purple-800 rounded-xl hover:bg-purple-50 dark:hover:bg-purple-950/30 transition-colors"
            >
              📋 Copia link invito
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
                  </li>
                )
              })}
            </ul>
          </div>
        </div>

        {/* Azioni */}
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
