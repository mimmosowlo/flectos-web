import { useState } from 'react'
import { copyText } from '../../lib/clipboard'
import { Modal } from '../ui/Modal'
import { ConfirmModal } from '../ui/ConfirmModal'
import { Icon } from '../ui/Icon'
import { useGroupStore } from '../../store/groupStore'
import { resolveDisplayName } from '../../lib/displayName'
import { useAuthStore } from '../../store/authStore'
import { useLeftGroupsStore } from '../../store/leftGroupsStore'
import { useProfileStore } from '../../store/profileStore'
import { useNicknameStore } from '../../store/nicknameStore'
import { Avatar } from '../ui/Avatar'
import { deleteGroup } from '../../lib/db/database'
import {
  addMember as addMemberService,
  removeMember as removeMemberService,
  rotateGroupKey as rotateGroupKeyService,
  updateGroupMetadata,
  generateInviteLink,
  notifyLeaving
} from '../../lib/nostr/groupService'
import { GroupPicturePicker } from '../ui/GroupPicturePicker'
import { resolvePubkeyInput } from '../../lib/nostr/nip05'
import type { NostrClient } from '../../lib/nostr/client'
import { useTranslation } from '../../i18n'
import { useMessaggio } from '../../i18n/messaggio'
import { daErrore } from '../../i18n/messaggio'
import type { GroupMember } from '../../types/nostr'
import { GroupAvatar } from '../ui/GroupAvatar'
import { isGroupSignerTimestampError } from '../../lib/nostr/groupSigning'

interface Props {
  groupId: string
  onClose: () => void
  nostrClient: NostrClient | null
}

export function GroupInfoPanel({ groupId, onClose, nostrClient }: Props) {
  const { t } = useTranslation()
  const { groups, activeGroup, setActiveGroup, deleteGroup: deleteGroupStore, updateGroup, groupKeys, setGroupKey, joinRequests, removeJoinRequest } = useGroupStore()
  const { publicKey, loginMethod } = useAuthStore()
  const { getProfile } = useProfileStore()
  const { getNickname } = useNicknameStore()

  const [confirmLeave, setConfirmLeave] = useState(false)
  const [addInput, setAddInput] = useState('')
  const [addError, setAddError] = useMessaggio()
  const [actionError, setActionError] = useMessaggio()
  const [adding, setAdding] = useState(false)
  const [removingPubkey, setRemovingPubkey] = useState<string | null>(null)
  const [rotating, setRotating] = useState(false)
  const [copied, setCopied] = useState(false)
  const [editingMeta, setEditingMeta] = useState(false)
  const [editName, setEditName] = useState('')
  const [editPicture, setEditPicture] = useState<string | undefined>(undefined)
  const [savingMeta, setSavingMeta] = useState(false)
  const [confirmRemoveMember, setConfirmRemoveMember] = useState<{ pubkey: string; name: string } | null>(null)

  const group = groups.find(g => g.groupId === groupId)
  const groupKey = groupKeys[groupId]
  const pendingRequests = joinRequests[groupId] ?? []

  if (!group) return null

  const isAdmin = group.myRole === 'admin'

  const handleLeave = async () => {
    // Avvisa gli admin PRIMA della cancellazione locale: dopo non sapremmo più
    // né chi sono né che il gruppo esisteva. Loro tolgono la nostra pubkey dalla
    // lista e, nel Tipo B, ruotano la chiave, senza, continueremmo a decifrare
    // ogni messaggio successivo del gruppo per sempre.
    if (publicKey) {
      await notifyLeaving({
        group, publicKey, loginMethod: loginMethod ?? 'generated', nostrClient
      }).catch(e => console.warn('[leave] avviso agli admin non inviato:', e))
    }
    // Marca il gruppo come "uscito" PRIMA di cancellarlo: impedisce che il replay
    // dell'invito dai relay lo ricrei al reload (vedi leftGroupsStore).
    if (publicKey) useLeftGroupsStore.getState().markLeft(publicKey, groupId)
    await deleteGroup(groupId)
    deleteGroupStore(groupId)
    if (activeGroup === groupId) setActiveGroup(null)
    onClose()
  }

  const startEditMeta = () => {
    setEditName(group.name)
    setEditPicture(group.picture)
    setEditingMeta(true)
  }

  const handleSaveMeta = async () => {
    if (!publicKey || !editName.trim()) return
    setSavingMeta(true)
    setActionError(null)
    try {
      const updated = await updateGroupMetadata({
        group,
        name: editName,
        picture: editPicture,
        publicKey,
        loginMethod: loginMethod ?? 'generated',
        nostrClient
      })
      updateGroup({ groupId, name: updated.name, picture: updated.picture })
      setEditingMeta(false)
    } catch (e) {
      setActionError(isGroupSignerTimestampError(e)
        ? { chiave: 'chat.group.error.signerTimestamp' }
        : daErrore(e, 'chat.error.sendFailed'))
    } finally {
      setSavingMeta(false)
    }
  }

  const copyInviteLink = async () => {
    const url = generateInviteLink(group)
    if (!(await copyText(url))) return
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  const handleAddMember = async (pubkeyOverride?: string) => {
    if (!publicKey) return
    setActionError(null)
    let newPubkey: string
    if (pubkeyOverride) {
      newPubkey = pubkeyOverride
    } else {
      const val = addInput.trim()
      if (!val || adding) return
      setAdding(true)
      setAddError(null)
      const res = await resolvePubkeyInput(val)
      if (!res.ok) {
        setAddError(res.reason === 'nip05_not_found'
          ? { chiave: 'chat.resolve.notFound' }
          : { chiave: 'chat.resolve.notValid' })
        setAdding(false)
        return
      }
      newPubkey = res.pubkey
      if (group.members.some(m => m.pubkey === newPubkey)) {
        setAddError({ chiave: 'chat.groupInfo.alreadyMember' })
        setAdding(false)
        return
      }
    }
    setAdding(true)
    setAddError(null)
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
      setActionError(isGroupSignerTimestampError(e)
        ? { chiave: 'chat.group.error.signerTimestamp' }
        : daErrore(e, 'chat.groupForm.addFailed'))
    } finally {
      setAdding(false)
    }
  }

  const handleRemoveMember = async (pubkeyToRemove: string) => {
    if (!publicKey) return
    setRemovingPubkey(pubkeyToRemove)
    setActionError(null)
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
    } catch (e) {
      setActionError(isGroupSignerTimestampError(e)
        ? { chiave: 'chat.group.error.signerTimestamp' }
        : daErrore(e, 'chat.error.sendFailed'))
    } finally {
      setRemovingPubkey(null)
    }
  }

  const handleRotateKey = async () => {
    if (!publicKey) return
    setRotating(true)
    setActionError(null)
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
    } catch (e) {
      setActionError(isGroupSignerTimestampError(e)
        ? { chiave: 'chat.group.error.signerTimestamp' }
        : daErrore(e, 'chat.error.sendFailed'))
    } finally {
      setRotating(false)
    }
  }

  return (
    <>
    <Modal
      onClose={onClose}
      title={t('chat.groupInfo.title')}
      footer={
        confirmLeave ? (
          <div className="space-y-2">
            <p className="text-xs text-gray-500 dark:text-gray-400">{t('chat.groupInfo.leaveConfirm')}</p>
            <div className="flex gap-2">
              <button
                onClick={handleLeave}
                className="flex-1 py-2 text-xs rounded-xl bg-red-500 text-white hover:bg-red-600 transition-colors font-medium"
              >
                {t('chat.groupInfo.leaveShort')}
              </button>
              <button
                onClick={() => setConfirmLeave(false)}
                className="flex-1 py-2 text-xs rounded-xl bg-gray-100 dark:bg-amoled-elevated text-gray-600 dark:text-gray-300 hover:bg-gray-200 transition-colors"
              >
                {t('chat.action.cancel')}
              </button>
            </div>
          </div>
        ) : (
          <button
            onClick={() => setConfirmLeave(true)}
            className="w-full py-2 touch:min-h-11 text-xs text-red-500 border border-red-200 dark:border-red-900/50 rounded-xl hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors"
          >
            {t('chat.groupInfo.leave')}
          </button>
        )
      }
    >
      <div>
          {actionError && <p role="alert" className="px-4 py-3 text-xs text-red-500">{actionError}</p>}
          {/* Avatar + nome */}
          <div className="flex flex-col items-center gap-2 py-5 px-4">
            {editingMeta ? (
              <>
                <GroupPicturePicker
                  picture={editPicture}
                  name={editName || group.name}
                  loginMethod={loginMethod ?? 'generated'}
                  onChange={setEditPicture}
                />
                <input
                  type="text"
                  value={editName}
                  onChange={e => setEditName(e.target.value)}
                  placeholder={t('chat.groupForm.namePlaceholder')}
                  className="w-48 text-center px-3 py-1.5 border border-gray-200 dark:border-amoled-border rounded-xl text-sm bg-white dark:bg-amoled-elevated text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-primary"
                />
                <div className="flex gap-2">
                  <button
                    onClick={() => setEditingMeta(false)}
                    disabled={savingMeta}
                    className="px-3 py-1 text-xs rounded-lg border border-gray-200 dark:border-amoled-border text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-amoled-elevated disabled:opacity-50"
                  >
                    {t('chat.action.cancel')}
                  </button>
                  <button
                    onClick={handleSaveMeta}
                    disabled={savingMeta || !editName.trim()}
                    className="px-3 py-1 text-xs rounded-lg bg-purple-600 text-white font-medium hover:bg-purple-700 disabled:opacity-50"
                  >
                    {savingMeta ? t('chat.action.saving') : t('chat.action.save')}
                  </button>
                </div>
              </>
            ) : (
              <>
                <GroupAvatar name={group.name} picture={group.picture} size="xl" shrink={false} />
                <div className="flex items-center gap-1.5">
                  <p className="font-semibold text-gray-900 dark:text-gray-100">{group.name}</p>
                  {isAdmin && (
                    <button
                      onClick={startEditMeta}
                      title={t('chat.groupInfo.editMeta')}
                      aria-label={t('chat.groupInfo.editMeta')}
                      className="text-gray-400 hover:text-purple-500 transition-colors"
                    >
                      <Icon name="edit" className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </>
            )}
            <div className="flex gap-2 text-xs text-gray-500 dark:text-gray-400 flex-wrap justify-center">
              <span className="px-2 py-0.5 bg-gray-100 dark:bg-amoled-elevated rounded-full">
                {group.groupType === 'small' ? t('chat.groupInfo.typeMultiRecipient') : t('chat.group.key')}
              </span>
              <span className="px-2 py-0.5 bg-gray-100 dark:bg-amoled-elevated rounded-full">
                <span className="inline-flex items-center gap-1"><Icon name={group.access === 'open' ? 'unlock' : 'lock'} className="w-3 h-3" />{group.access === 'open' ? t('chat.groupForm.accessOpen') : t('chat.groupForm.accessClosed')}</span>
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
              className="w-full inline-flex items-center justify-center gap-1.5 py-2 text-xs text-purple-600 dark:text-purple-400 border border-purple-200 dark:border-purple-800 rounded-xl hover:bg-purple-50 dark:hover:bg-purple-950/30 transition-colors"
            >
              <Icon name={copied ? 'check' : 'copy'} className="w-3.5 h-3.5" />
              {copied ? t('chat.groupInfo.linkCopied') : t('chat.groupInfo.copyInviteLink')}
            </button>
          </div>

          {/* Lista membri */}
          <div className="px-4 pb-2">
            <p className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-2">
              {t('chat.groupForm.members', { count: group.members.length })}
            </p>
            <ul className="space-y-0.5">
              {group.members.map(member => {
                const profile = getProfile(member.pubkey)
                const isSelf = member.pubkey === publicKey
                const displayName = resolveDisplayName(getNickname(member.pubkey), profile, member.pubkey)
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
                        {isSelf && <span className="ml-1 text-xs text-gray-500 dark:text-gray-400">({t('chat.you').toLowerCase()})</span>}
                      </p>
                    </div>
                    {member.role === 'admin' && (
                      <span className="text-xs px-1.5 py-0.5 bg-purple-100 dark:bg-purple-900/40 text-purple-600 dark:text-purple-400 rounded-full font-medium">
                        {t('group.role.admin')}
                      </span>
                    )}
                    {isAdmin && !isSelf && (
                      <button
                        onClick={() => setConfirmRemoveMember({ pubkey: member.pubkey, name: displayName })}
                        disabled={isRemoving}
                        className="w-6 h-6 flex items-center justify-center rounded-full text-gray-500 dark:text-gray-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors disabled:opacity-40"
                        title={t('chat.groupForm.removeMember')}
                      >
                        {isRemoving ? (
                          <span className="w-3 h-3 border-2 border-red-400 border-t-transparent rounded-full animate-spin" />
                        ) : <Icon name="close" className="w-3.5 h-3.5" />}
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
                {t('chat.groupInfo.pendingRequests', { count: pendingRequests.length })}
              </p>
              <ul className="space-y-1">
                {pendingRequests.map(req => {
                  const profile = getProfile(req.pubkey)
                  const displayName = resolveDisplayName(getNickname(req.pubkey), profile, req.pubkey)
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
                        {t('chat.groupInfo.approve')}
                      </button>
                      <button
                        onClick={() => removeJoinRequest(groupId, req.pubkey)}
                        className="w-6 h-6 flex items-center justify-center rounded-full text-gray-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors shrink-0"
                        title={t('chat.groupInfo.reject')}
                        aria-label={t('chat.groupInfo.reject')}
                      >
                        <Icon name="close" className="w-3.5 h-3.5" />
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
                {t('chat.groupForm.addMember')}
              </p>
              <div className="flex gap-2">
                <input
                  type="text"
                  placeholder={t('chat.groupForm.memberPlaceholder')}
                  value={addInput}
                  onChange={e => { setAddInput(e.target.value); setAddError(null) }}
                  onKeyDown={e => e.key === 'Enter' && !adding && handleAddMember()}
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

              {/* F-14: l'audit segnalava "nessuna disclosure". Chi aggiunge deve
                  sapere cosa sta concedendo, sono due comportamenti opposti a
                  seconda del tipo di gruppo, e prima non lo diceva nulla. */}
              {group.groupType === 'large' && (
                <p className="text-[11px] leading-snug text-gray-500 dark:text-gray-400 mt-2">
                  {group.access === 'open'
                    ? t('chat.groupInfo.disclosureOpen')
                    : t('chat.groupInfo.disclosureClosed')}
                </p>
              )}
            </div>
          )}

          {/* Ruota chiave (solo admin + Tipo B) */}
          {isAdmin && group.groupType === 'large' && (
            <div className="px-4 pb-4">
              <button
                onClick={handleRotateKey}
                disabled={rotating}
                className="w-full py-2 touch:min-h-11 text-xs text-amber-600 dark:text-amber-400 border border-amber-200 dark:border-amber-800/50 rounded-xl hover:bg-amber-50 dark:hover:bg-amber-950/20 transition-colors disabled:opacity-50"
              >
                {rotating ? (
                  <span className="flex items-center justify-center gap-2">
                    <span className="w-3 h-3 border-2 border-amber-400 border-t-transparent rounded-full animate-spin" />
                    {t('chat.groupInfo.rotating')}
                  </span>
                ) : <span className="flex items-center justify-center gap-1.5"><Icon name="refresh" className="w-3.5 h-3.5" /> {t('chat.groupInfo.rotate')}</span>}
              </button>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-1 text-center">
                {t('chat.groupInfo.rotateHint')}
              </p>
            </div>
          )}
      </div>
    </Modal>
    {confirmRemoveMember && (
      <ConfirmModal
        title={t('ui.confirm.removeMember.title')}
        body={t('ui.confirm.removeMember.body', { name: confirmRemoveMember.name })}
        confirmLabel={t('ui.confirm.removeMember.action')}
        cancelLabel={t('ui.confirm.cancel')}
        onConfirm={() => {
          const pk = confirmRemoveMember.pubkey
          setConfirmRemoveMember(null)
          void handleRemoveMember(pk)
        }}
        onCancel={() => setConfirmRemoveMember(null)}
      />
    )}
    </>
  )
}
