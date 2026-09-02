import { useNicknameStore } from '../../store/nicknameStore'
import { useProfileStore } from '../../store/profileStore'
import { resolveDisplayName } from '../../lib/displayName'

/**
 * Nome da mostrare per un peer, letto SOLO dalle cache già in memoria.
 *
 * Non fa fetch: una chiamata in arrivo deve comparire subito, e andare a
 * chiedere il profilo a un relay nel momento in cui squilla significherebbe sia
 * ritardare lo squillo sia aprire una connessione verso relay scelti da chi
 * chiama. Se il profilo non è in cache si mostra l'npub abbreviata, che è
 * corretto e non spoofabile.
 */
export function usePeerName(pubkey: string | null): string {
  const nickname = useNicknameStore((s) => (pubkey ? s.nicknames[pubkey] : undefined))
  const profile = useProfileStore((s) => (pubkey ? s.profiles[pubkey] : undefined))
  return pubkey ? resolveDisplayName(nickname, profile, pubkey) : ''
}
