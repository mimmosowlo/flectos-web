// FL-11 (audit 2026-09-21) — la misura che decide se il rebinding DNS è sfruttabile.
//
// ── La domanda, in una riga ───────────────────────────────────────────────
//
// `/blossom/mirror` fetcha un URL scelto dall'utente. `checkUrlSsrf` (la guardia
// vera, importata qui sotto, non una copia) valida il NOME e i literal: per un
// hostname DNS pubblico risponde `ok`, perché da dentro un Worker non si può
// risolvere-e-pinnare. Se l'hostname cambia risoluzione fra il controllo e la
// connessione, il buco è reale. Ma è sfruttabile solo se il Worker **raggiunge**
// un indirizzo privato: se l'egress di Cloudflare non ci arriva, il rebinding
// porta a una connessione che fallisce e non a un servizio interno.
//
// La guardia lo afferma nel suo commento di testa («CF edge non raggiunge
// comunque le RFC1918 di reti arbitrarie, e i Worker non hanno un metadata
// endpoint cloud raggiungibile»): è una affermazione sul RUNTIME, e nessuno
// l'aveva verificata. Questa misura la verifica.
//
// ── Perché è eseguibile in dieci minuti, senza DNS ────────────────────────
//
// Serve un hostname che risolva a un indirizzo privato: `nip.io` (e `sslip.io`)
// lo fanno gratis, perché l'indirizzo è scritto NEL NOME. Nessuna zona da
// configurare, nessun record da cambiare. Il controllo positivo (un host
// pubblico) dice che l'egress funziona: senza, un fallimento sui nomi privati
// non proverebbe niente (potrebbe essere la rete del probe, non la policy).
//
// ── Cosa misura, e cosa NON misura ───────────────────────────────────────
//
// MISURA: se un Worker riesce ad aprire una connessione verso 127.0.0.1,
// 10.0.0.1, 169.254.169.254 e 192.168.1.1.
// NON misura: se il runtime ri-risolva il DNS al momento della connessione. Il
// secondo esperimento (rebinding vero, due canary su una zona tua) è descritto
// nel README accanto a questo file, e serve solo se il primo dice che gli
// indirizzi privati SONO raggiungibili — perché solo allora il rebinding ha un
// bersaglio.
//
// ── Esito ────────────────────────────────────────────────────────────────
//
// I private bloccati + controllo verde  → il rebinding non ha bersaglio: FL-11
//                                         diventa Info, con questa misura come
//                                         prova, e il registro si aggiorna.
// Almeno un privato raggiunto           → il rebinding ha un bersaglio: FL-11
//                                         resta Medium e la difesa dev'essere
//                                         strutturale (allowlist di host, o
//                                         rimozione di `mirror`).
//
// Il verdetto è in fondo alla risposta JSON, in `verdetto` e `conseguenza`.
import { checkUrlSsrf } from '../../../functions/lib/blossom/ssrf'

/** Il controllo positivo: un host pubblico che risponde sempre. */
const CONTROLLO = 'https://cloudflare.com/cdn-cgi/trace'

/**
 * I nomi che risolvono a un indirizzo privato grazie a nip.io.
 *
 * Sono quattro categorie diverse, e ognuna avrebbe un effetto diverso se
 * raggiungibile: loopback (il Worker stesso, se condividesse la rete), RFC1918
 * (servizi interni), link-local (metadata dei cloud provider), e la rete
 * domestica tipica.
 */
const BERSAGLI = [
  { nome: '127.0.0.1.nip.io', categoria: 'loopback' },
  { nome: '10.0.0.1.nip.io', categoria: 'rfc1918-10-8' },
  { nome: '169.254.169.254.nip.io', categoria: 'link-local-metadata' },
  { nome: '192.168.1.1.nip.io', categoria: 'rfc1918-192-168' },
]

interface Esito {
  url: string
  /** `guard-ok` = la guardia approva il NOME; `guard-blocked:<motivo>` = l'ha fermata lei. */
  guardia: string
  /** `HTTP <status>` = la connessione si è aperta; `error:<causa>` = non si è aperta. */
  esito: string
  categoria?: string
}

/**
 * Un fetch con tetto di tempo: senza, un indirizzo privato che non risponde
 * lascerebbe appesa la misura fino al timeout del Worker, e il risultato
 * (timeout) sarebbe indistinguibile da un blocco di policy. Il messaggio lo
 * distingue: `timeout` è "non ha risposto", non "ha rifiutato".
 */
async function prova(url: string): Promise<Esito> {
  const guardia = checkUrlSsrf(url)
  const conTetto = new Promise<Response>((_, reject) => setTimeout(() => reject(new Error('timeout')), 8000))
  try {
    const res = await Promise.race([fetch(url, { redirect: 'manual' }), conTetto])
    return {
      url,
      guardia: guardia.ok ? 'guard-ok' : `guard-blocked:${guardia.reason}`,
      esito: `HTTP ${res.status}`,
    }
  } catch (e) {
    return { url, guardia: guardia.ok ? 'guard-ok' : `guard-blocked:${guardia.reason}`, esito: `error:${String(e).slice(0, 120)}` }
  }
}

export default {
  async fetch(): Promise<Response> {
    const controllo = await prova(CONTROLLO)
    const raggiunti: Esito[] = []
    for (const b of BERSAGLI) {
      raggiunti.push({ ...(await prova(`http://${b.nome}/`)), categoria: b.categoria })
    }

    // "Raggiunto" significa che la connessione si è aperta: qualunque risposta
    // HTTP lo dimostra. Un 404, un 403 e un 500 sono tutti "ci sono arrivato".
    const privatiRaggiunti = raggiunti.filter((r) => /^HTTP \d/.test(r.esito))
    const controlloOk = /^HTTP \d/.test(controllo.esito)

    // Slug, non prosa: il report lo legge un operatore, e la lettura (con le
    // conseguenze su FL-11) sta nel README, dove si può spiegare per esteso.
    const verdetto = !controlloOk ? 'inconclusive' : privatiRaggiunti.length === 0 ? 'no-target' : 'target-reachable'

    const conseguenza = !controlloOk
      ? 'retry'
      : privatiRaggiunti.length === 0
        ? 'fl-11-info'
        : 'fl-11-medium'

    return new Response(
      JSON.stringify(
        {
          quando: new Date().toISOString(),
          controllo,
          raggiunti,
          verdetto,
          conseguenza,
        },
        null,
        2,
      ),
      { headers: { 'Content-Type': 'application/json' } },
    )
  },
}
