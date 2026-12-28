import { Modal } from '../ui/Modal'
import { Icon } from '../ui/Icon'
import { Avatar } from '../ui/Avatar'
import { GroupAvatar } from '../ui/GroupAvatar'
import { SavedMessagesAvatar } from '../ui/SavedMessagesAvatar'
import { useAuthStore } from '../../store/authStore'
import { useBlockStore } from '../../store/blockStore'
import { useChatStore } from '../../store/chatStore'
import { useGroupStore } from '../../store/groupStore'
import { useProfileStore } from '../../store/profileStore'
import { useNicknameStore } from '../../store/nicknameStore'
import { resolveDisplayName } from '../../lib/displayName'
import { MAX_SHARED_FILES } from '../../lib/share/shareTargetPolicy'
import type { IncomingSharePayload } from '../../lib/share/incomingShare'
import { useTranslation } from '../../i18n'

interface Props {
  payload: IncomingSharePayload
  onClose: () => void
  onPickChat: (pubkey: string) => void
  onPickGroup: (groupId: string) => void
  onPickDrive?: (() => void) | null
}

export function ShareTargetModal({
  payload,
  onClose,
  onPickChat,
  onPickGroup,
  onPickDrive,
}: Props) {
  const { t } = useTranslation()
  const publicKey = useAuthStore((s) => s.publicKey)
  const isBlocked = useBlockStore((s) => s.isBlocked)
  const conversations = useChatStore((s) => s.conversations)
  const groups = useGroupStore((s) => s.groups)
  const profiles = useProfileStore((s) => s.profiles)
  const nicknames = useNicknameStore((s) => s.nicknames)

  const activeGroups = groups.filter((g) => !g.removed && !g.unconfirmed)
  const otherConversations = conversations.filter((c) => c.contactPubkey !== publicKey && !(publicKey && isBlocked(publicKey, c.contactPubkey)))
  const hasOtherTargets = activeGroups.length > 0 || otherConversations.length > 0

  const previewTitle =
    payload.kind === 'text'
      ? payload.text
      : payload.files.length === 1
        ? payload.files[0].name
        : t('chat.shareTarget.multipleFiles', {
            count: payload.files.length,
            name: payload.files[0].name,
          })

  return (
    <Modal onClose={onClose} title={t('chat.shareTarget.title')}>
      <div className="p-3 sm:p-4 space-y-3">
        <div className="rounded-xl bg-gray-50 dark:bg-amoled-elevated border border-gray-100 dark:border-amoled-border px-3.5 py-2.5 flex items-start gap-2.5">
          {payload.kind === 'files' && (
            <div className="w-8 h-8 rounded-lg bg-primary/10 dark:bg-purple-500/15 text-primary dark:text-purple-300 flex items-center justify-center shrink-0 mt-0.5">
              <Icon name="clip" className="w-4 h-4" />
            </div>
          )}
          <div className="min-w-0 flex-1 space-y-0.5">
            <p className="text-xs sm:text-sm text-gray-700 dark:text-gray-200 line-clamp-2 break-words">
              {previewTitle}
            </p>
            {payload.kind === 'files' && payload.caption && (
              <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
                {payload.caption}
              </p>
            )}
            {payload.kind === 'files' && payload.truncatedCount > 0 && (
              <p className="text-[11px] text-amber-600 dark:text-amber-400">
                {t('chat.shareTarget.limitNotice', { max: MAX_SHARED_FILES })}
              </p>
            )}
          </div>
        </div>

        <div className="max-h-[50dvh] overflow-y-auto -mx-1 px-1 space-y-1">
          {publicKey && (
            <button
              type="button"
              onClick={() => onPickChat(publicKey)}
              className="w-full flex items-center gap-3 px-2.5 py-2 touch:min-h-11 rounded-xl hover:bg-gray-100 dark:hover:bg-amoled-elevated transition-colors text-left"
            >
              <SavedMessagesAvatar size="sm" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-gray-900 dark:text-gray-100 truncate">
                  {t('chat.savedMessages.title')}
                </p>
                <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
                  {t('chat.savedMessages.subtitle')}
                </p>
              </div>
            </button>
          )}

          {payload.kind === 'files' && onPickDrive && (
            <button
              type="button"
              onClick={onPickDrive}
              className="w-full flex items-center gap-3 px-2.5 py-2 touch:min-h-11 rounded-xl hover:bg-gray-100 dark:hover:bg-amoled-elevated transition-colors text-left"
            >
              <div className="w-8 h-8 rounded-full bg-purple-100 dark:bg-purple-900/40 text-primary dark:text-purple-300 flex items-center justify-center shrink-0">
                <Icon name="clip" className="w-4 h-4" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-gray-900 dark:text-gray-100 truncate">
                  {t('chat.shareTarget.drive')}
                </p>
                <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
                  {t('chat.shareTarget.driveSubtitle')}
                </p>
              </div>
            </button>
          )}

          {activeGroups.length > 0 && (
            <div className="pt-2">
              <p className="px-2.5 pb-1 text-[11px] font-semibold uppercase tracking-wider text-primary dark:text-purple-300">
                {t('chat.shareTarget.groupsSection')}
              </p>
              {activeGroups.map((group) => (
                <button
                  key={group.groupId}
                  type="button"
                  onClick={() => onPickGroup(group.groupId)}
                  className="w-full flex items-center gap-3 px-2.5 py-2 touch:min-h-11 rounded-xl hover:bg-gray-100 dark:hover:bg-amoled-elevated transition-colors text-left"
                >
                  <GroupAvatar name={group.name} picture={group.picture} size="sm" />
                  <span className="text-sm text-gray-900 dark:text-gray-100 truncate">
                    {group.name}
                  </span>
                </button>
              ))}
            </div>
          )}

          {otherConversations.length > 0 && (
            <div className="pt-2">
              <p className="px-2.5 pb-1 text-[11px] font-semibold uppercase tracking-wider text-primary dark:text-purple-300">
                {t('chat.shareTarget.chatsSection')}
              </p>
              {otherConversations.map((conv) => {
                const profile = profiles[conv.contactPubkey]
                const name = resolveDisplayName(
                  nicknames[conv.contactPubkey],
                  profile,
                  conv.contactPubkey,
                )
                return (
                  <button
                    key={conv.contactPubkey}
                    type="button"
                    onClick={() => onPickChat(conv.contactPubkey)}
                    className="w-full flex items-center gap-3 px-2.5 py-2 touch:min-h-11 rounded-xl hover:bg-gray-100 dark:hover:bg-amoled-elevated transition-colors text-left"
                  >
                    <Avatar
                      pubkey={conv.contactPubkey}
                      picture={profile?.picture}
                      name={name}
                      size="sm"
                    />
                    <span className="text-sm text-gray-900 dark:text-gray-100 truncate">
                      {name}
                    </span>
                  </button>
                )
              })}
            </div>
          )}

          {!hasOtherTargets && (
            <p className="text-xs text-gray-500 dark:text-gray-400 text-center py-3 px-2">
              {t('chat.shareTarget.empty')}
            </p>
          )}
        </div>
      </div>
    </Modal>
  )
}
