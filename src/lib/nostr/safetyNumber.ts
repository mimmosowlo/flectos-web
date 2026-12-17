// Numero di sicurezza: impronta condivisa di una conversazione fra due chiavi.
//
// PERCHÉ ESISTE
//
// Fino a qui l'unico modo di sapere con chi si sta parlando erano il nome
// visualizzato e il badge NIP-05. Entrambi vengono da un `kind:0`, cioè da un
// evento che arriva dai relay, e il NIP-05 lo verifica il dominio DICHIARATO
// dentro quell'evento, quindi chi controlla `attacker.com` ottiene un badge
// verde per `alice@attacker.com`. Verificare gli eventi in arrivo (che ora si
// fa) impedisce a un relay di manomettere il profilo di Alice, ma NON aiuta se
// la pubkey che credi di Alice non è mai stata di Alice: lì non c'è niente da
// falsificare, l'evento è autentico e appartiene a un'altra persona.
//
// L'unica difesa contro quel caso è confrontare qualcosa FUORI BANDA: al
// telefono, di persona, su un canale diverso. Questo è quel qualcosa.
//
// COSA GARANTISCE E COSA NO
//
// Se il numero che vedi tu e quello che vede l'altra persona coincidono, state
// usando esattamente la stessa coppia di chiavi. Se differiscono, almeno uno dei
// due sta parlando con qualcun altro. Non dice NULLA su chi controlla la chiave:
// quello lo stabilisce il confronto umano.
//
// COME È COSTRUITO
//
// SHA-256 delle due pubkey concatenate in ordine lessicografico, così i due
// lati calcolano lo stesso valore senza doversi accordare su chi è "primo", e
// se ne prendono i primi 10 byte, cioè 80 bit. Non è la sicurezza di 256 bit:
// è la soglia oltre la quale costruire una collisione mirata costa più di quel
// che vale ingannare una singola conversazione, e sotto la quale il numero
// diventa troppo lungo da leggere ad alta voce, che è l'unico modo in cui
// verrà usato davvero. Un'impronta che nessuno confronta protegge zero.

import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { sha256 } from '@noble/hashes/sha2.js'

const HEX64 = /^[0-9a-f]{64}$/i

/** Byte dell'impronta. 80 bit: leggibile a voce, costoso da collidere. */
const BYTE_IMPRONTA = 10

/**
 * 64 emoji distinte (singolo codepoint Unicode, senza variation selector),
 * identiche ad Android (`SafetyNumber.kt`) per il confronto rapido a voce/visivo.
 */
export const SAFETY_EMOJI_TABLE = [
  '🐶', '🐱', '🦊', '🐻', '🐼', '🐨', '🦁', '🐸',
  '🐵', '🦉', '🦋', '🐢', '🐙', '🐬', '🐳', '🦄',
  '🌸', '🌻', '🌵', '🌴', '🍄', '🍀', '🍁', '🍎',
  '🍋', '🍉', '🍓', '🍒', '🥑', '🍕', '🥨', '🍩',
  '☕', '🍯', '🔥', '💧', '⚡', '🌙', '⭐', '🌈',
  '🌞', '🪐', '🌊', '🌋', '🚀', '⛵', '🚲', '🚂',
  '⚓', '🧭', '🔑', '🔒', '🔔', '💎', '👑', '🎸',
  '🎺', '🎯', '🎲', '🧩', '💡', '📚', '🧲', '🔮',
] as const

function safetyDigest(pubkeyA: string, pubkeyB: string): Uint8Array | null {
  const a = pubkeyA?.toLowerCase()
  const b = pubkeyB?.toLowerCase()
  if (!HEX64.test(a ?? '') || !HEX64.test(b ?? '')) return null

  // Ordine lessicografico: entrambi i lati devono ottenere lo stesso valore
  // senza scambiarsi nulla.
  const [primo, secondo] = a <= b ? [a, b] : [b, a]
  return sha256(new Uint8Array([...hexToBytes(primo), ...hexToBytes(secondo)]))
}

/**
 * Numero di sicurezza fra due pubkey, in gruppi di quattro cifre esadecimali.
 *
 * Restituisce `null` se una delle due chiavi non è una pubkey valida: meglio
 * non mostrare nulla che mostrare un'impronta calcolata su spazzatura, che
 * l'utente confronterebbe in buona fede.
 */
export function safetyNumber(pubkeyA: string, pubkeyB: string): string | null {
  const digest = safetyDigest(pubkeyA, pubkeyB)
  if (!digest) return null
  const hex = bytesToHex(digest.slice(0, BYTE_IMPRONTA))
  return (hex.match(/.{4}/g) ?? []).join(' ').toUpperCase()
}

/** 6 emoji deterministiche derivate dallo stesso digest SHA-256 (parità Android). */
export function safetyEmojis(pubkeyA: string, pubkeyB: string): string[] | null {
  const digest = safetyDigest(pubkeyA, pubkeyB)
  if (!digest) return null
  const out: string[] = []
  for (let i = 0; i < 6; i++) {
    out.push(SAFETY_EMOJI_TABLE[digest[i] & 0x3f])
  }
  return out
}
