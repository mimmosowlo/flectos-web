import { groupReplaceableKey, useReplaceableSyncStore } from '../../store/replaceableSyncStore'
import { RUMOR_FUTURE_TOLERANCE_SEC } from './nip17'
import { t } from '../../i18n'

// Due modifiche locali nello stesso secondo devono avere timestamp distinti:
// il ricevente rifiuta i replay con created_at <= baseline. Tutti i destinatari
// di UNA modifica ricevono invece lo stesso timestamp del rumor.
export function nextGroupTimestamp(
  groupId: string, kind: 39100 | 39101, ownerPubkey: string,
  now = Math.floor(Date.now() / 1000),
): number {
  const syncKey = groupReplaceableKey(groupId, kind)
  const issuedKey = `${ownerPubkey}:${syncKey}`
  const sync = useReplaceableSyncStore.getState()
  if (!sync.isReady()) throw new Error(t('chat.error.sendFailed'))
  const baseline = sync.applied[syncKey] ?? 0
  const timestamp = Math.max(now, baseline + 1, (sync.issued[issuedKey] ?? 0) + 1)
  // Non emettere una versione che il clamp dei ricevitori trasformerebbe in
  // un'altra data; una baseline fuori tolleranza richiede prima un recupero.
  if (!Number.isSafeInteger(timestamp) || timestamp > now + RUMOR_FUTURE_TOLERANCE_SEC) {
    throw new Error(t('chat.error.sendFailed'))
  }
  useReplaceableSyncStore.setState({ issued: { ...sync.issued, [issuedKey]: timestamp } })
  return timestamp
}
