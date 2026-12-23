// FL-15 (audit 2026-09-21): «il path raw-WS dell'inbox consegna i gift wrap
// senza verificarli». **La premessa non regge**, e questo file la fissa.
//
// Cosa diceva: `subscribeInbox` (`src/lib/nostr/inbox.ts`) chiama `onEvent(msg[2])`
// senza verificare niente, mentre gli altri percorsi verificano. È vero, ed è
// corretto: quella è una callback di TRASPORTO, e il suo mestiere è consegnare
// l'evento alla stessa pipeline di ogni altro relay. La verifica sta un livello
// sotto, nel consumatore, e c'è in entrambi i rami:
//
//  - DM e messaggi di gruppo (`ChatLayout.onEvent` → `unwrapGiftWrapAny`) →
//    `verifySealSchnorr` sul seal PRIMA di decifrarne il contenuto, e
//    `parseRumor` che pretende `rumor.pubkey === seal.pubkey`;
//  - signaling delle chiamate (`callStore.handleWrap` → `unwrapEphemeral`) →
//    `verifyEvent`, cioè id ricalcolato + firma, con un commento che spiega
//    perché lì la sola firma sull'id dichiarato non basta.
//
// Perché un guardiano, se non c'è niente da correggere: perché la verifica è UN
// LIVELLO SOTTO il punto in cui il finding la cercava, e "un livello sotto" è
// esattamente il posto in cui una verifica sparisce senza che nessuno se ne
// accorga. Le asserzioni qui sotto sono di ORDINE (si verifica prima di usare) e
// di PERCORSO (chi consuma l'inbox è uno solo, e verifica).
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

const leggi = (p: string) => readFileSync(p, 'utf8')

function tsFiles(dir: string, acc: string[] = []): string[] {
  for (const nome of readdirSync(dir)) {
    const p = join(dir, nome)
    if (statSync(p).isDirectory()) {
      if (nome === '__tests__') continue
      tsFiles(p, acc)
    } else if (/\.tsx?$/.test(nome)) acc.push(p)
  }
  return acc
}

describe('la verifica dei wrap dell\'inbox sta nel consumatore, e c\'è (FL-15)', () => {
  it('il seal si verifica PRIMA di decifrarne il contenuto', () => {
    // Proprietà di ordine: verificare dopo aver usato il dato non è verificare.
    // Vale per entrambi i percorsi, worker e NIP-07.
    const src = leggi('src/lib/nostr/nip17.ts')
    const verifiche = [...src.matchAll(/verifySealSchnorr\(seal\)/g)].map((m) => m.index ?? -1)
    // Due forme, una per percorso: il worker (`nip44Decrypt(seal.content`) e il
    // signer remoto/NIP-07 (`nip44.decrypt(seal.pubkey, seal.content`).
    const decifrature = [
      ...src.matchAll(/nip44Decrypt\(seal\.content|nip44\.decrypt\(seal\.pubkey, seal\.content/g),
    ].map((m) => m.index ?? -1)
    expect(verifiche).toHaveLength(2) // unwrapGiftWrap + unwrapGiftWrapAny (NIP-07)
    expect(decifrature).toHaveLength(2)
    for (const d of decifrature) {
      // Il confronto è DENTRO la stessa funzione: la verifica dell'altro percorso
      // sta prima nel file ma non vale per questa decifratura. Si prende il corpo
      // dal bordo della funzione fino alla decifratura.
      const inizio = src.lastIndexOf('async function', d)
      const corpo = src.slice(inizio, d)
      expect(corpo).toMatch(/verifySealSchnorr\(seal\)/)
    }
  })

  it('il rumor è legato al seal: mittente e hash', () => {
    const src = leggi('src/lib/nostr/nip17.ts')
    // Senza questo, un seal valido di Alice potrebbe portare un rumor di Bob.
    expect(src).toContain('rumor.pubkey !== seal.pubkey')
    expect(src).toContain('rumor.id !== getEventHash(rumor)')
  })

  it('il signaling delle chiamate usa `verifyEvent`, non la sola firma sull\'id dichiarato', () => {
    const src = leggi('src/lib/calls/ephemeralWrap.ts')
    expect(src).toContain('verifyEvent(inner)')
    // La freschezza è parte della difesa: un evento vecchio non è una chiamata.
    expect(src).toMatch(/SIGNAL_MAX_AGE_SEC/)
  })

  it('l\'inbox ha UN consumatore, e passa dai due percorsi verificati', () => {
    // Se domani nascesse un secondo consumatore di `subscribeInbox`, la sua
    // verifica andrebbe guardata: meglio un test rosso che un percorso senza
    // controlli. `ChatLayout` instrada i DM su `unwrapGiftWrapAny` e il signaling
    // su `handleWrap` (che passa da `unwrapEphemeral`).
    // Si esclude il file che la DEFINISCE: cerchiamo i chiamanti.
    const chiamanti = tsFiles('src')
      .filter((f) => f !== 'src/lib/nostr/inbox.ts')
      .filter((f) => /subscribeInbox\(/.test(leggi(f)))
    expect(chiamanti).toEqual(['src/components/chat/ChatLayout.tsx'])
    const layout = leggi('src/components/chat/ChatLayout.tsx')
    expect(layout).toContain('unwrapGiftWrapAny(')
    expect(layout).toContain('handleWrap(')
  })
})
