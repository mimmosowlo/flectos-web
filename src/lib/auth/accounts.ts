import { useAuthStore } from '../../store/authStore'
import { useAccountsStore } from '../../store/accountsStore'
import { useConversationPrefsStore } from '../../store/conversationPrefsStore'
import { useEphemeralTimerStore } from '../../store/ephemeralTimerStore'
import { usePinnedMessagesStore } from '../../store/pinnedMessagesStore'
import { useLeftGroupsStore } from '../../store/leftGroupsStore'
import { useDeclinedGroupInvitesStore } from '../../store/declinedGroupInvitesStore'
import { useDeletedMessagesStore } from '../../store/deletedMessagesStore'
import { useHiddenMessagesStore } from '../../store/hiddenMessagesStore'
import { useBackupStore } from '../../store/backupStore'
import { useSettingsStore } from '../../store/settingsStore'
import { pruneLegacyOwnerSlice } from '../crypto/encryptedStorage'
import { deleteIdentityDb } from '../db/database'
import { unlockWithPasskeyFor, hasPasskey, clearPasskey } from './passkey'
import { getDesktopBridge } from '../desktop/bridge'

// Passa a un altro account già noto SENZA cancellare i dati (il partizionamento del
// DB li tiene separati per identità). Con passkey → sblocco biometrico mirato e
// switch immediato. Senza passkey (nsec/generated non protetto, o signer remoto)
// non possiamo recuperare la chiave in modo sicuro, nessuna nsec in chiaro su
// disco, quindi ritorniamo 'needs-login' e il chiamante manda l'utente alla
// schermata di accesso per quell'identità.
export async function switchToAccount(pubkey: string): Promise<'switched' | 'needs-login'> {
  if (useAuthStore.getState().publicKey === pubkey) return 'switched'
  const desktop = getDesktopBridge()
  if (desktop) {
    const privkey = await desktop.keychain.unlockKey(pubkey).catch(() => null)
    if (!privkey) return 'needs-login'
    const storedMethod = useAccountsStore.getState().accounts.find((a) => a.pubkey === pubkey)?.loginMethod
    const loginMethod = storedMethod === 'generated' || storedMethod === 'nsec' ? storedMethod : 'nsec'
    await useAuthStore.getState().setAuth({ publicKey: pubkey, privateKey: privkey, loginMethod })
    return 'switched'
  }
  if (!hasPasskey(pubkey)) return 'needs-login'
  // FL-07: la chiave è già nel worker dopo lo sblocco: qui non passa un hex.
  const { loginMethod } = await unlockWithPasskeyFor(pubkey)
  await useAuthStore.getState().setAuth({ publicKey: pubkey, loginMethod, keyInWorker: true })
  return 'switched'
}

// Rimuove completamente un account dal device: DB per-identità, passkey locale e
// voce del registry. Se è quello attivo, prima esce (closeDb). NON tocca i relay né
// il backup NIP-78 (quello richiede la nsec e si gestisce da IdentityPanel).
export async function removeAccount(pubkey: string): Promise<void> {
  if (useAuthStore.getState().publicKey === pubkey) {
    await useAuthStore.getState().logout()
  }
  await deleteIdentityDb(pubkey)
  clearPasskey(pubkey)
  const desktop = getDesktopBridge()
  if (desktop) await desktop.keychain.deleteKey(pubkey).catch(() => {})
  useAccountsStore.getState().removeAccount(pubkey)
  useConversationPrefsStore.getState().clearOwner(pubkey)
  useEphemeralTimerStore.getState().clearOwner(pubkey)
  usePinnedMessagesStore.getState().clearOwner(pubkey)
  useLeftGroupsStore.getState().clearOwner(pubkey)
  useDeclinedGroupInvitesStore.getState().clearOwner(pubkey)
  useDeletedMessagesStore.getState().clearOwner(pubkey)
  useHiddenMessagesStore.getState().clearOwner(pubkey)
  useBackupStore.getState().clearOwner(pubkey)
  useSettingsStore.getState().clearInboxOptOut(pubkey)
  const legacySlices: readonly [string, readonly string[]][] = [
    ['flectos-pinned-messages', ['pins']],
    ['flectos-declined-group-invites', ['declined']],
    ['flectos-deleted-messages', ['deleted']],
    ['flectos-ephemeral-timers', ['timers']],
    ['flectos-hidden-messages', ['hidden']],
    ['flectos-left-groups', ['left']],
    ['nostr-conversation-prefs', ['pinned', 'muted', 'verified', 'manualUnread', 'archived', 'callsTabSeenAt', 'chatCallsReadAt']],
  ]
  for (const [storeName, fields] of legacySlices) {
    pruneLegacyOwnerSlice(storeName, pubkey, fields)
  }
  dimenticaChiaviLocali(pubkey)
}

/**
 * Le preferenze cifrate per identità (`nome::<pubkey>`) e la DB-key cifrata
 * (`flectos-dbkey-<pubkey>`) restavano in localStorage dopo la rimozione
 * dell'account, anche se il database che servivano non c'era più (audit
 * 2026-12-05, W-SEC-5). Si tolgono solo le chiavi di QUESTA identità.
 */
export function dimenticaChiaviLocali(pubkey: string, storage: Storage = localStorage): void {
  const prefix16 = pubkey.slice(0, 16).toLowerCase()
  const daTogliere: string[] = []
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i)
    if (
      k && (
        k.endsWith('::' + pubkey) ||
        k.startsWith('flectos-dbkey-' + pubkey) ||
        k === 'flectos-calls-cleared:' + prefix16 ||
        k === 'flectos-backup-prompt:' + prefix16
      )
    ) {
      daTogliere.push(k)
    }
  }
  for (const k of daTogliere) storage.removeItem(k)
}
