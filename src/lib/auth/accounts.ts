import { useAuthStore } from '../../store/authStore'
import { useAccountsStore } from '../../store/accountsStore'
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
  dimenticaChiaviLocali(pubkey)
}

/**
 * Le preferenze cifrate per identità (`nome::<pubkey>`) e la DB-key cifrata
 * (`flectos-dbkey-<pubkey>`) restavano in localStorage dopo la rimozione
 * dell'account, anche se il database che servivano non c'era più (audit
 * 2026-12-05, W-SEC-5). Si tolgono solo le chiavi di QUESTA identità.
 */
export function dimenticaChiaviLocali(pubkey: string, storage: Storage = localStorage): void {
  const daTogliere: string[] = []
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i)
    if (k && (k.endsWith('::' + pubkey) || k.startsWith('flectos-dbkey-' + pubkey))) daTogliere.push(k)
  }
  for (const k of daTogliere) storage.removeItem(k)
}
