import { useAuthStore } from '../../store/authStore'
import { useAccountsStore } from '../../store/accountsStore'
import { deleteIdentityDb } from '../db/database'
import { unlockWithPasskeyFor, hasPasskey, clearPasskey } from './passkey'

// Passa a un altro account già noto SENZA cancellare i dati (il partizionamento del
// DB li tiene separati per identità). Con passkey → sblocco biometrico mirato e
// switch immediato. Senza passkey (nsec/generated non protetto, o signer remoto)
// non possiamo recuperare la chiave in modo sicuro — nessuna nsec in chiaro su
// disco — quindi ritorniamo 'needs-login' e il chiamante manda l'utente alla
// schermata di accesso per quell'identità.
export async function switchToAccount(pubkey: string): Promise<'switched' | 'needs-login'> {
  if (useAuthStore.getState().publicKey === pubkey) return 'switched'
  if (!hasPasskey(pubkey)) return 'needs-login'
  const { privkeyHex, loginMethod } = await unlockWithPasskeyFor(pubkey)
  await useAuthStore.getState().setAuth({ publicKey: pubkey, privateKey: privkeyHex, loginMethod })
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
  useAccountsStore.getState().removeAccount(pubkey)
}
