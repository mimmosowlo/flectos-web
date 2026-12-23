import { useCallback, useEffect, useState } from 'react'

/**
 * Scelta del dispositivo di USCITA audio durante una chiamata (cuffie, casse,
 * monitor…).
 *
 * Non si chiama "vivavoce" perché non lo è: si sceglie fra le uscite che il
 * browser ELENCA, e capsula auricolare / altoparlante compaiono in quell'elenco
 * solo se il sistema decide di esporli. Su un computer sono casse e cuffie; su
 * un telefono dipende dal browser, e non è una cosa che possiamo garantire.
 *
 * Stato del supporto, verificato il 2026-09-05 (caniuse + MDN):
 *   · Chrome, Edge, Firefox, Opera desktop  → sì
 *   · Safari desktop e iOS                  → sì dalla 18.4
 *   · Chrome Android, Samsung Internet,
 *     Firefox Android                       → NO, nessuna API
 *
 * Per questo il controllo si NASCONDE dove non è supportato invece di
 * disabilitarsi: un pulsante presente e inerte prometterebbe qualcosa che non
 * possiamo mantenere. E per lo stesso motivo non si assume nulla su quali
 * uscite esistano: si mostra ciò che c'è.
 */

/** Il browser sa cambiare l'uscita audio? Vedi la tabella qui sopra. */
export function audioOutputSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof HTMLMediaElement !== 'undefined' &&
    'setSinkId' in HTMLMediaElement.prototype
  )
}

type ConSink = HTMLMediaElement & { setSinkId?: (id: string) => Promise<void> }

/**
 * Applica l'uscita scelta a un elemento media.
 *
 * Fallisce in silenzio di proposito: se il dispositivo è stato staccato o il
 * browser rifiuta, l'audio continua sull'uscita predefinita. Interrompere una
 * chiamata perché non si è potuta cambiare la cassa sarebbe sproporzionato.
 */
export async function applySink(el: HTMLMediaElement | null, deviceId: string): Promise<void> {
  if (!el || !deviceId) return
  const conSink = el as ConSink
  if (typeof conSink.setSinkId !== 'function') return
  try {
    await conSink.setSinkId(deviceId)
  } catch {
    /* uscita non disponibile: resta quella predefinita */
  }
}

export interface AudioOutput {
  supported: boolean
  devices: MediaDeviceInfo[]
  /** '' = uscita predefinita del sistema. */
  selected: string
  select: (deviceId: string) => void
}

/**
 * [active] tiene l'elenco aggiornato solo durante la chiamata: enumerare i
 * dispositivi fuori da lì non serve a nessuno, ed è comunque un'informazione
 * sull'hardware dell'utente che non ha motivo di essere letta a riposo.
 */
export function useAudioOutput(active: boolean): AudioOutput {
  const supported = audioOutputSupported()
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  const [selected, setSelected] = useState('')

  const refresh = useCallback(async () => {
    if (!supported) return
    try {
      const tutti = await navigator.mediaDevices.enumerateDevices()
      setDevices(tutti.filter((d) => d.kind === 'audiooutput'))
    } catch {
      // enumerateDevices può fallire in contesti non sicuri o con i permessi
      // negati: si resta senza elenco, e il controllo non compare.
      setDevices([])
    }
  }, [supported])

  useEffect(() => {
    if (!active || !supported) {
      setDevices([])
      return
    }
    void refresh()
    // Le cuffie si collegano e si staccano a chiamata in corso: senza questo,
    // l'elenco resterebbe quello del momento in cui la chiamata è partita.
    const md = navigator.mediaDevices
    md.addEventListener?.('devicechange', refresh)
    return () => md.removeEventListener?.('devicechange', refresh)
  }, [active, supported, refresh])

  // Il dispositivo scelto è stato staccato: si torna alla predefinita invece di
  // restare puntati su un id che non esiste più.
  useEffect(() => {
    if (selected && devices.length > 0 && !devices.some((d) => d.deviceId === selected)) {
      setSelected('')
    }
  }, [devices, selected])

  return { supported, devices, selected, select: setSelected }
}
