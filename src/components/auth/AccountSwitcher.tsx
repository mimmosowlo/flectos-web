import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { nip19 } from 'nostr-tools'
import { useAuthStore } from '../../store/authStore'
import { useAccountsStore } from '../../store/accountsStore'
import { useProfileStore } from '../../store/profileStore'
import { hasPasskey } from '../../lib/auth/passkey'
import { switchToAccount, removeAccount } from '../../lib/auth/accounts'
import { Avatar } from '../ui/Avatar'
import { Icon } from '../ui/Icon'

interface Props {
  onClose: () => void
}

export function AccountSwitcher({ onClose }: Props) {
  const navigate = useNavigate()
  const activePubkey = useAuthStore((s) => s.publicKey)
  const logout = useAuthStore((s) => s.logout)
  const accounts = useAccountsStore((s) => s.accounts)
  const profiles = useProfileStore((s) => s.profiles)

  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null)

  const displayName = (pubkey: string) => {
    const p = profiles[pubkey]
    const acc = accounts.find((a) => a.pubkey === pubkey)
    return (
      acc?.nickname ||
      p?.display_name ||
      p?.name ||
      nip19.npubEncode(pubkey).slice(0, 12) + '…'
    )
  }

  const handleSwitch = async (pubkey: string) => {
    setError(null)
    setBusy(pubkey)
    try {
      const res = await switchToAccount(pubkey)
      if (res === 'needs-login') {
        // Account senza passkey: nessuna chiave recuperabile in sicurezza →
        // esci (i dati restano) e manda l'utente alla schermata di accesso.
        await logout()
        navigate('/login')
        onClose()
        return
      }
      onClose()
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Cambio account fallito')
    } finally {
      setBusy(null)
    }
  }

  const handleRemove = async (pubkey: string) => {
    setError(null)
    setBusy(pubkey)
    try {
      await removeAccount(pubkey)
      setConfirmRemove(null)
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Rimozione fallita')
    } finally {
      setBusy(null)
    }
  }

  const handleAdd = async () => {
    // Aggiungere un account = uscire (i dati dell'attivo restano nel suo DB) e
    // accedere con una nuova identità dalla schermata di login.
    await logout()
    navigate('/login')
    onClose()
  }

  const others = accounts.filter((a) => a.pubkey !== activePubkey)

  return (
    <div className="space-y-2">
      <p className="text-xs font-semibold uppercase tracking-wider text-gray-400 dark:text-gray-600">
        Account
      </p>

      {others.map((acc) => {
        const isBusy = busy === acc.pubkey
        const locked = !hasPasskey(acc.pubkey)
        if (confirmRemove === acc.pubkey) {
          return (
            <div key={acc.pubkey} className="flex items-center gap-2 p-2 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50">
              <span className="flex-1 text-xs text-red-700 dark:text-red-300">
                Rimuovere l'account? I suoi dati locali verranno cancellati.
              </span>
              <button
                onClick={() => handleRemove(acc.pubkey)}
                disabled={isBusy}
                className="px-2.5 py-1 rounded-lg bg-red-600 text-white text-xs font-medium hover:bg-red-700 disabled:opacity-50"
              >
                {isBusy ? '…' : 'Rimuovi'}
              </button>
              <button
                onClick={() => setConfirmRemove(null)}
                className="px-2.5 py-1 rounded-lg text-xs text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-amoled-elevated"
              >
                Annulla
              </button>
            </div>
          )
        }
        return (
          <div key={acc.pubkey} className="flex items-center gap-2.5 p-2 rounded-xl hover:bg-gray-50 dark:hover:bg-amoled-elevated transition-colors">
            <Avatar
              pubkey={acc.pubkey}
              picture={profiles[acc.pubkey]?.picture}
              name={profiles[acc.pubkey]?.name || profiles[acc.pubkey]?.display_name}
              size="sm"
            />
            <div className="flex-1 min-w-0">
              <p className="text-sm text-gray-800 dark:text-gray-200 truncate">{displayName(acc.pubkey)}</p>
              <p className="text-xs text-gray-400 dark:text-gray-600 flex items-center gap-1">
                <Icon name={locked ? 'key' : 'fingerprint'} className="w-3 h-3 shrink-0" />
                {locked ? 'richiede la nsec' : 'sblocco biometrico'}
              </p>
            </div>
            <button
              onClick={() => handleSwitch(acc.pubkey)}
              disabled={isBusy}
              className="px-3 py-1.5 rounded-lg bg-primary text-white text-xs font-medium hover:bg-primary-light disabled:opacity-50 shrink-0"
            >
              {isBusy ? '…' : locked ? 'Accedi' : 'Passa a'}
            </button>
            <button
              onClick={() => setConfirmRemove(acc.pubkey)}
              aria-label="Rimuovi account"
              className="w-7 h-7 flex items-center justify-center text-gray-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 rounded-lg shrink-0"
            >
              <Icon name="close" className="w-4 h-4" />
            </button>
          </div>
        )
      })}

      <button
        onClick={handleAdd}
        className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl border border-dashed border-gray-300 dark:border-amoled-border text-sm text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-amoled-elevated transition-colors"
      >
        ＋ Aggiungi account
      </button>

      {error && <p className="text-xs text-red-500 dark:text-red-400">{error}</p>}
    </div>
  )
}
