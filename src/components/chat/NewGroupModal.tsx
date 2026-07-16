import { useState } from 'react'
import { Modal } from '../ui/Modal'
import { Icon } from '../ui/Icon'
import { resolvePubkeyInput } from '../../lib/nostr/nip05'
import { useAuthStore } from '../../store/authStore'
import { useGroupStore } from '../../store/groupStore'
import { createGroup } from '../../lib/nostr/groupService'
import { GroupPicturePicker } from '../ui/GroupPicturePicker'
import type { NostrClient } from '../../lib/nostr/client'
import type { GroupType, GroupAccess } from '../../types/nostr'

interface Props {
  onClose: () => void
  onCreated: (groupId: string) => void
  nostrClient: NostrClient | null
  /** Torna alla vista precedente (es. tab "Chat privata") invece di chiudere. */
  onBack?: () => void
}

export function NewGroupModal({ onClose, onCreated, nostrClient, onBack }: Props) {
  const { publicKey, loginMethod } = useAuthStore()
  const { addGroup, setGroupKey } = useGroupStore()
  const [name, setName] = useState('')
  const [picture, setPicture] = useState<string | undefined>(undefined)
  const [npubInput, setNpubInput] = useState('')
  const [members, setMembers] = useState<string[]>([])
  const [npubError, setNpubError] = useState('')
  const [resolving, setResolving] = useState(false)
  const [groupType, setGroupType] = useState<GroupType>('small')
  const [access, setAccess] = useState<GroupAccess>('closed')
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState('')

  const addMember = async () => {
    const val = npubInput.trim()
    if (!val || resolving) return
    setResolving(true)
    setNpubError('')
    try {
      const res = await resolvePubkeyInput(val)
      if (!res.ok) {
        setNpubError(res.reason === 'nip05_not_found'
          ? 'Identità NIP-05 non trovata. Controlla l\'identificativo.'
          : 'npub, pubkey hex o NIP-05 (nome@dominio) non valido.')
        return
      }
      const pubkey = res.pubkey
      if (pubkey === publicKey) { setNpubError('Non puoi aggiungere te stesso.'); return }
      if (members.includes(pubkey)) { setNpubError('Già aggiunto.'); return }
      setMembers(prev => [...prev, pubkey])
      setNpubInput('')
    } finally {
      setResolving(false)
    }
  }

  const removeMember = (pk: string) => setMembers(prev => prev.filter(m => m !== pk))

  const handleCreate = async () => {
    if (!publicKey || !name.trim() || members.length === 0) return
    setCreating(true)
    setCreateError('')
    try {
      const { group, groupKey } = await createGroup({
        name: name.trim(),
        picture,
        memberPubkeys: members,
        groupType,
        access,
        publicKey,
        loginMethod: loginMethod ?? 'generated',
        nostrClient
      })
      addGroup(group)
      if (groupKey) setGroupKey(groupKey)
      onCreated(group.groupId)
    } catch (e) {
      setCreateError(e instanceof Error ? e.message : 'Creazione fallita')
    } finally {
      setCreating(false)
    }
  }

  return (
    <Modal
      onClose={onClose}
      onBack={onBack}
      title="Crea gruppo"
      footer={
        <div className="flex gap-2">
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
      }
    >
      <div className="p-5 space-y-4">
        {/* Foto (opzionale) */}
        <div className="flex justify-center">
          <GroupPicturePicker
            picture={picture}
            name={name || '?'}
            loginMethod={loginMethod ?? 'generated'}
            onChange={setPicture}
          />
        </div>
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
                <span className="inline-flex items-center justify-center gap-1.5">
                  <Icon name={t === 'small' ? 'contacts' : 'key'} className="w-3.5 h-3.5" />
                  {t === 'small' ? 'Piccolo (≤10)' : 'Grande (>10)'}
                </span>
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
                <span className="inline-flex items-center justify-center gap-1.5">
                  <Icon name={a === 'closed' ? 'lock' : 'unlock'} className="w-3.5 h-3.5" />
                  {a === 'closed' ? 'Chiuso' : 'Aperto'}
                </span>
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
              placeholder="npub1…, pubkey hex o nome@dominio.it"
              value={npubInput}
              onChange={e => { setNpubInput(e.target.value); setNpubError('') }}
              onKeyDown={e => e.key === 'Enter' && !resolving && addMember()}
              className="flex-1 px-3 py-2 border border-gray-200 dark:border-amoled-border rounded-xl text-xs bg-white dark:bg-amoled-elevated text-gray-900 dark:text-gray-100 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-primary"
            />
            <button
              onClick={addMember}
              disabled={resolving || !npubInput.trim()}
              aria-label="Aggiungi membro"
              className="px-3 py-2 bg-gradient-to-br from-primary-light to-purple-500 text-white dark:text-amoled-bg text-xs rounded-xl hover:brightness-110 transition font-medium disabled:opacity-50 inline-flex items-center justify-center"
            >
              {resolving ? '…' : <Icon name="plus" className="w-4 h-4" />}
            </button>
          </div>
          {resolving && (
            <p className="text-xs text-gray-500 dark:text-gray-400">Risoluzione NIP-05 in corso…</p>
          )}
          {npubError && <p className="text-xs text-red-500">{npubError}</p>}
          {members.length > 0 && (
            <ul className="space-y-1 max-h-28 overflow-y-auto">
              {members.map(pk => (
                <li key={pk} className="flex items-center justify-between py-1 px-2 bg-gray-50 dark:bg-amoled-elevated rounded-lg">
                  <span className="text-xs font-mono text-gray-600 dark:text-gray-300 truncate">{pk.slice(0, 12)}…</span>
                  <button onClick={() => removeMember(pk)} aria-label="Rimuovi membro" className="text-gray-400 hover:text-red-500 ml-2"><Icon name="close" className="w-3.5 h-3.5" /></button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {createError && <p className="text-xs text-red-500">{createError}</p>}
      </div>
    </Modal>
  )
}
