// Suoneria delle chiamate, sintetizzata con WebAudio.
//
// Nessun file audio: un mp3 andrebbe scelto, licenziato, servito e scaricato,
// per un suono che sono tre righe di oscillatore. Sintetizzarlo evita anche di
// aggiungere un asset alla CSP e al precache del service worker.
//
// Cadenza italiana: 1 secondo di tono, 4 di pausa, a 425 Hz — la frequenza degli
// standard telefonici europei. Riconoscibile senza sembrare una notifica.

/** Il tono in uscita è più discreto: lo senti tu, non la stanza. */
const VOLUME = { incoming: 0.22, outgoing: 0.1 } as const
const FREQ_HZ = 425
const TONE_MS = 1000
const CYCLE_MS = 5000

type RingKind = keyof typeof VOLUME

let ctx: AudioContext | null = null
let timer: ReturnType<typeof setInterval> | null = null
let vibrateTimer: ReturnType<typeof setInterval> | null = null

function audioContext(): AudioContext | null {
  // Guardia esplicita: questo modulo viene importato anche da percorsi senza
  // DOM (i test dello store). Senza, `window.AudioContext` lancia un
  // ReferenceError e fa cadere codice che con l'audio non c'entra nulla.
  if (typeof window === 'undefined') return null
  if (ctx) return ctx
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctor) return null
  ctx = new Ctor()
  return ctx
}

/**
 * Un singolo squillo. Le rampe di attacco e rilascio non sono un vezzo: senza,
 * l'onda parte e si interrompe di netto e si sente un click sgradevole a ogni
 * ripetizione.
 */
function beep(kind: RingKind): void {
  const ac = audioContext()
  if (!ac || ac.state === 'closed') return

  const osc = ac.createOscillator()
  const gain = ac.createGain()
  osc.type = 'sine'
  osc.frequency.value = FREQ_HZ

  const t0 = ac.currentTime
  const t1 = t0 + TONE_MS / 1000
  const peak = VOLUME[kind]
  gain.gain.setValueAtTime(0, t0)
  gain.gain.linearRampToValueAtTime(peak, t0 + 0.02)
  gain.gain.setValueAtTime(peak, t1 - 0.05)
  gain.gain.linearRampToValueAtTime(0, t1)

  osc.connect(gain).connect(ac.destination)
  osc.start(t0)
  osc.stop(t1)
}

/**
 * Avvia la suoneria. Ripetuta finché non si chiama stopRing().
 *
 * Sul primo squillo l'AudioContext può essere sospeso: le policy autoplay dei
 * browser lo tengono fermo finché l'utente non ha interagito con la pagina.
 * Si prova a riattivarlo, ma se il tentativo fallisce NON è un errore da
 * mostrare — è il motivo per cui la notifica di sistema (che passa da un canale
 * diverso) non è un di più ma la vera rete di sicurezza.
 */
export function startRing(kind: RingKind): void {
  stopRing()
  const ac = audioContext()
  if (ac?.state === 'suspended') void ac.resume().catch(() => undefined)

  beep(kind)
  timer = setInterval(() => beep(kind), CYCLE_MS)

  // Vibrazione solo in entrata: il telefono in tasca è il caso in cui la
  // suoneria da sola non basta. Alcuni browser la ignorano senza interazione
  // recente, e va bene così.
  if (kind === 'incoming' && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    const pattern = [600, 400, 600]
    navigator.vibrate(pattern)
    vibrateTimer = setInterval(() => navigator.vibrate(pattern), CYCLE_MS)
  }
}

export function stopRing(): void {
  if (timer) clearInterval(timer)
  timer = null
  if (vibrateTimer) clearInterval(vibrateTimer)
  vibrateTimer = null
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') navigator.vibrate(0)
}

/**
 * Prepara l'audio approfittando di un gesto dell'utente.
 *
 * Va chiamata da un handler di click qualunque, all'avvio dell'app: creare e
 * sbloccare l'AudioContext quando l'utente sta già interagendo è l'unico modo
 * per far suonare una chiamata che arriva DOPO, quando un gesto non c'è.
 */
export function primeRingtone(): void {
  const ac = audioContext()
  if (ac?.state === 'suspended') void ac.resume().catch(() => undefined)
}
