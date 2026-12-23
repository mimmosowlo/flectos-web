import { useEffect, useState } from 'react'
import { cachedIceConfig, iceCacheVersion, resolveIceServers, subscribeIceCache } from './iceServers'
import { useAuthStore } from '../../store/authStore'

/**
 * Esiste un TURN utilizzabile per questa identità? `null` finché non si sa.
 *
 * Serve a non promettere una protezione che non possiamo applicare: le opzioni
 * "nascondi il mio indirizzo" non hanno alcun effetto senza un relay, e
 * mostrarle attive sarebbe una bugia rivolta proprio a chi si è preso la briga
 * di configurarsi.
 *
 * Interroga la rete SOLO se le chiamate sono accese e la cache è fredda: la
 * richiesta è firmata NIP-98, e con un signer remoto quella firma è un giro di
 * andata e ritorno che non va imposto a chi le chiamate non le usa nemmeno. La
 * configurazione resta in cache una decina di minuti, quindi aprire e chiudere
 * le Impostazioni non costa nulla.
 */
export function useRelayAvailability(enabled: boolean): boolean | null {
  const loginMethod = useAuthStore((a) => a.loginMethod)
  const [hasRelay, setHasRelay] = useState<boolean | null>(() => cachedIceConfig()?.hasRelay ?? null)
  // Segue le variazioni della cache condivisa: la tab Chiamate la aggiorna (e
  // l'acquisto del piano la azzera) mentre questo hook è già montato, e senza
  // seguirla il riepilogo in cima continuerebbe a dire "indirizzo visibile" a
  // chi ha appena comprato il relay.
  const [versione, setVersione] = useState(iceCacheVersion)
  useEffect(() => subscribeIceCache(() => setVersione(iceCacheVersion())), [])

  useEffect(() => {
    if (!enabled) {
      setHasRelay(null)
      return
    }
    const inCache = cachedIceConfig()
    if (inCache) {
      setHasRelay(inCache.hasRelay)
      return
    }
    let annullato = false
    resolveIceServers(loginMethod ?? 'generated')
      // resolveIceServers non rifiuta mai (degrada a solo-STUN), ma se lo
      // facesse la risposta onesta resterebbe la stessa: senza un relay
      // raggiungibile l'indirizzo esce.
      .then((c) => { if (!annullato) setHasRelay(c.hasRelay) })
      .catch(() => { if (!annullato) setHasRelay(false) })
    return () => { annullato = true }
  }, [enabled, loginMethod, versione])

  return hasRelay
}
