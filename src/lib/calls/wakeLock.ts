// Wake Lock dello schermo durante una chiamata.
//
// PERCHÉ SERVE. Su Android, quando lo schermo si spegne, l'ingresso audio del
// browser smette di consegnare campioni; Chrome aspetta 12 secondi, poi ferma la
// sorgente, porta la traccia microfono in stato `ended` e spara l'evento
// (chromium:722335, CL 2899413004). Da lì in poi il sender spedisce silenzio:
// l'altra persona non sente più niente, la chiamata sembra viva, e ce ne si
// accorge solo guardando il proprio schermo. Un'app nativa risolve con un
// foreground service più un partial wake lock, che il web non ha: qui l'unica
// leva è NON far spegnere lo schermo.
//
// Il recupero della traccia (vedi callSession) resta la rete di sicurezza per i
// casi in cui il lock non basta o non c'è: blocco manuale del telefono,
// un'altra app che prende il microfono, browser senza l'API.
//
// Stato del supporto, verificato il 2026-09-18 su caniuse: Chrome ed Edge
// (desktop e Android), Safari 16.4+ (iOS compreso), Firefox 126+, Samsung
// Internet 14+. Manca su Firefox ESR e sui browser più vecchi, e lì il lock
// semplicemente non si prende: la chiamata non deve dipenderne.

import { useEffect } from 'react'

/** Il browser sa tenere acceso lo schermo? */
export function wakeLockSupported(): boolean {
  return typeof navigator !== 'undefined' && 'wakeLock' in navigator
}

/**
 * Prende il lock dello schermo e restituisce la funzione che lo rilascia.
 *
 * Separato dall'hook perché è qui che sta la logica delicata — richiedere solo
 * con la pagina visibile, riacquisire al ritorno, rilasciare sempre — e così si
 * può provare senza montare un componente React.
 *
 * Sul documento nascosto `request()` viene rifiutata ("The document is not
 * visible"), quindi non si tenta nemmeno: si aspetta il ritorno, che è già
 * registrato. Il fallimento è silenzioso di proposito: risparmio energetico,
 * permesso negato o API assente non sono motivi per interrompere una chiamata, e
 * non c'è niente che l'utente possa fare al riguardo.
 */
export function attivaWakeLockSchermo(): () => void {
  if (!wakeLockSupported() || typeof document === 'undefined') return () => {}
  let sentinel: WakeLockSentinel | null = null
  let rilasciato = false

  async function acquisisci(): Promise<void> {
    // Con il documento nascosto il browser rifiuta la richiesta: tentarla
    // sarebbe solo un errore in console.
    if (rilasciato || sentinel || document.visibilityState !== 'visible') return
    try {
      const preso = await navigator.wakeLock.request('screen')
      // Il lock può essere rilasciato dal browser in qualsiasi momento (batteria
      // scarica, pagina nascosta): tenere il riferimento a un sentinel rilasciato
      // farebbe credere di essere coperti mentre non lo si è più.
      preso.addEventListener('release', () => {
        if (sentinel === preso) sentinel = null
      })
      sentinel = preso
    } catch {
      sentinel = null
    }
  }

  function onVisibility(): void {
    // La pagina che torna visibile ha PERSO il lock: è il browser a rilasciarlo
    // quando va nascosta, non un'azione nostra. Senza questa riacquisizione il
    // lock varrebbe solo fino al primo passaggio in secondo piano, cioè quasi
    // mai per una chiamata che dura.
    if (document.visibilityState === 'visible') void acquisisci()
  }

  void acquisisci()
  document.addEventListener('visibilitychange', onVisibility)
  return () => {
    rilasciato = true
    document.removeEventListener('visibilitychange', onVisibility)
    void sentinel?.release().catch(() => undefined)
    sentinel = null
  }
}

/**
 * Tiene acceso lo schermo finché `attivo` resta true.
 *
 * Un hook e non una funzione a mano perché il ciclo di vita è la parte delicata:
 * il lock va rilasciato SEMPRE, anche quando la chiamata finisce per un errore o
 * il componente smonta. Un lock dimenticato consuma la batteria di chi lo lascia
 * acceso e non si nota — nessuna spia dice "schermo bloccato".
 */
export function useCallWakeLock(attivo: boolean): void {
  useEffect(() => (attivo ? attivaWakeLockSchermo() : undefined), [attivo])
}
