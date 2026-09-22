// parseRange decide byte serviti e 206/416: un errore qui corrompe i download
// parziali (video/file grandi). Copre le tre forme + i limiti. Funzione pura.
import { describe, it, expect } from 'vitest'
import { parseRange, serverHostOf } from '../http'

const SIZE = 1000

describe('parseRange', () => {
  it('nessun header -> null (si serve l\'intero)', () => {
    expect(parseRange(null, SIZE)).toBeNull()
    expect(parseRange(undefined, SIZE)).toBeNull()
  })
  it('malformato -> null', () => {
    expect(parseRange('bytes=abc', SIZE)).toBeNull()
    expect(parseRange('items=0-10', SIZE)).toBeNull()
    expect(parseRange('bytes=-', SIZE)).toBeNull()
  })
  it('range chiuso bytes=0-499', () => {
    expect(parseRange('bytes=0-499', SIZE)).toEqual({ offset: 0, length: 500 })
  })
  it('range aperto bytes=500- -> fino alla fine', () => {
    expect(parseRange('bytes=500-', SIZE)).toEqual({ offset: 500, length: 500 })
  })
  it('end oltre la size viene clampato', () => {
    expect(parseRange('bytes=990-100000', SIZE)).toEqual({ offset: 990, length: 10 })
  })
  it('coda bytes=-200 -> ultimi 200 byte', () => {
    expect(parseRange('bytes=-200', SIZE)).toEqual({ offset: 800, length: 200 })
  })
  it('coda piu\' grande della size -> tutto il blob', () => {
    expect(parseRange('bytes=-5000', SIZE)).toEqual({ offset: 0, length: SIZE })
  })
  it('start >= size -> unsatisfiable (416)', () => {
    expect(parseRange('bytes=1000-1100', SIZE)).toBe('unsatisfiable')
  })
  it('end < start -> unsatisfiable', () => {
    expect(parseRange('bytes=500-400', SIZE)).toBe('unsatisfiable')
  })
  it('coda zero -> unsatisfiable', () => {
    expect(parseRange('bytes=-0', SIZE)).toBe('unsatisfiable')
  })
})

// serverHostOf alimenta il controllo del tag `server` di BUD-11: se restituisse
// il valore sbagliato, il server rifiuterebbe i token dei propri client (o,
// peggio, accetterebbe quelli emessi per un altro host). Il valore deve essere
// quello che il CLIENT ha nell'URL, porta inclusa.
describe('serverHostOf', () => {
  it('dominio nudo, senza schema ne\' percorso', () => {
    expect(serverHostOf(new Request('https://blossom.example/upload'))).toBe('blossom.example')
  })
  it('la porta esplicita resta: in sviluppo il client manda localhost:8788', () => {
    expect(serverHostOf(new Request('http://localhost:8788/upload'))).toBe('localhost:8788')
  })
  it('normalizzato in minuscolo', () => {
    expect(serverHostOf(new Request('https://Blossom.Example/upload'))).toBe('blossom.example')
  })
})
