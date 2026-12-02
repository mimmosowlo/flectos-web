import { describe, expect, it } from 'vitest'
import { nip19 } from 'nostr-tools'
import { parseContactInput } from '../contactInput'

const HEX = 'a'.repeat(63) + 'b'
const NPUB = nip19.npubEncode(HEX)
const NPROFILE = nip19.nprofileEncode({ pubkey: HEX, relays: ['wss://nos.lol'] })

describe('parseContactInput', () => {
  it('npub, con o senza prefisso nostr: (il QR del pannello identita\' lo ha)', () => {
    expect(parseContactInput(NPUB)).toEqual({ kind: 'pubkey', pubkey: HEX })
    expect(parseContactInput(`nostr:${NPUB}`)).toEqual({ kind: 'pubkey', pubkey: HEX })
    expect(parseContactInput(`  NOSTR:${NPUB.toUpperCase()}  `)).toEqual({ kind: 'pubkey', pubkey: HEX })
  })

  it('nprofile: prende la pubkey e ignora i relay', () => {
    expect(parseContactInput(NPROFILE)).toEqual({ kind: 'pubkey', pubkey: HEX })
    expect(parseContactInput(`nostr:${NPROFILE}`)).toEqual({ kind: 'pubkey', pubkey: HEX })
  })

  it('hex a 64 caratteri, normalizzato in minuscolo', () => {
    expect(parseContactInput(HEX.toUpperCase())).toEqual({ kind: 'pubkey', pubkey: HEX })
  })

  it('NIP-05, normalizzato in minuscolo', () => {
    expect(parseContactInput('Mario@Flectos.com')).toEqual({ kind: 'nip05', address: 'mario@flectos.com' })
    expect(parseContactInput('_@flectos.com')).toEqual({ kind: 'nip05', address: '_@flectos.com' })
  })

  it('invito a un gruppo di flectos.com: ricostruisce il percorso dai soli parametri noti', () => {
    const r = parseContactInput(`https://flectos.com/#/group/join?id=abc_123&name=Amici&admin=${HEX.toUpperCase()}&evil=1`)
    expect(r).toEqual({ kind: 'groupInvite', query: `id=abc_123&name=Amici&admin=${HEX}` })
  })

  it('invito in formato vecchio: conserva `key` perche\' la pagina lo riconosca e lo rifiuti', () => {
    const r = parseContactInput(`https://flectos.com/#/group/join?id=abc_123&key=${HEX.toUpperCase()}`)
    expect(r).toEqual({ kind: 'groupInvite', query: `id=abc_123&key=${HEX}` })
    // Una `key` malformata non passa.
    expect(parseContactInput('https://flectos.com/#/group/join?id=abc_123&key=zz')).toEqual({ kind: 'groupInvite', query: 'id=abc_123' })
  })

  it('un nprofile con un byte TLV spaiato e\' rifiutato, non blocca la scheda', () => {
    // Con nostr-tools 2.23.5 questo input mandava nip19.decode in un ciclo
    // infinito: bastava inquadrare un QR fatto apposta per congelare la scheda.
    // TLV: [0, 32, 32 byte di pubkey] + un byte spaiato in coda.
    const malformato = 'nprofile1qqsqwpc8qurswpc8qurswpc8qurswpc8qurswpc8qurswpc8qurswpcp7zkg02'
    const t0 = Date.now()
    expect(parseContactInput(malformato)).toBeNull()
    expect(Date.now() - t0).toBeLessThan(1000)
  })

  it('rifiuta npub/nprofile corrotti e altri tipi bech32', () => {
    expect(parseContactInput(NPUB.slice(0, -1) + (NPUB.endsWith('q') ? 'p' : 'q'))).toBeNull()
    expect(parseContactInput(nip19.noteEncode(HEX))).toBeNull()
    expect(parseContactInput(`nostr:${nip19.nsecEncode(new Uint8Array(32).fill(1))}`)).toBeNull()
  })

  it('casi ostili: niente URL estranei, schemi pericolosi o testo enorme', () => {
    for (const bad of [
      'https://evil.example/#/group/join?id=abc',
      'https://flectos.com.evil.example/#/group/join?id=abc',
      'http://flectos.com/#/group/join?id=abc',
      'https://flectos.com/#/drive',
      'https://flectos.com/#/group/join?id=../../x',
      'https://flectos.com/#/group/join',
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      `nostr:mario@flectos.com`,
      'mario@localhost',
      'ciao',
      '',
      '   ',
      NPUB + 'x'.repeat(3000),
    ]) {
      expect(parseContactInput(bad), bad.slice(0, 60)).toBeNull()
    }
  })
})
