// Invio di una condivisione Drive a un contatto via gift-wrap NIP-17. Il messaggio
// è un normale DM kind:14 (testo + link di share): un client Nostr generico mostra
// un link cliccabile, Flectos lo rende come card. La chiave viaggia dentro il DM
// cifrato E2E, non in un URL pubblico. Spec: Fase Drive §sharing (gift-wrap).

import { NostrClient } from '../nostr/client'
import { createGiftWrapsAny } from '../nostr/nip17'
import { useAuthStore } from '../../store/authStore'
import { useRelayStore } from '../../store/relayStore'

/** Invia `text` (contenente il link di share) come DM NIP-17 alla pubkey. */
export async function sendShareDM(text: string, toPubkey: string): Promise<void> {
  const { publicKey, loginMethod } = useAuthStore.getState()
  if (!publicKey) throw new Error('Non autenticato.')
  const client = new NostrClient(useRelayStore.getState().relays)
  try {
    const { toRecipient, toSelf } = await createGiftWrapsAny(text, publicKey, toPubkey, loginMethod)
    await client.publishDmPair(toRecipient, toSelf, toPubkey)
  } finally {
    client.close()
  }
}
