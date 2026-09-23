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
// ── La lezione del PRIMO giro (2026-09-23), che ha cambiato lo strumento ───
//
// Il primo deploy ha risposto `HTTP 403` su TUTTI e quattro i bersagli —
// compreso `10.0.0.1` e `127.0.0.1`, dove non c'è nessun servizio in ascolto —
// e la prima versione di questo file ha concluso `target-reachable`, cioè
// «Medium confermata».
//
// Era sbagliata, e l'errore era dello strumento: la regola era «qualunque status
// HTTP = la connessione si è aperta», e un 403 è uno status. Ma un 403 non può
// venire da un host dove non c'è niente: risponde qualcosa SUL PERCORSO. La
// regola non distingueva una risposta della DESTINAZIONE da una risposta di
// POLICY, e avrebbe portato a irrigidire `/mirror` (allowlist di host, o
// rimozione) per un rischio che la misura non aveva dimostrato.
//
// La correzione non è un'euristica sui marcatori (`cf-ray`, `server`): è un
// esperimento DENTRO l'esperimento — i **bersagli morti**. Due indirizzi privati
// dove non c'è nulla in ascolto (un 10/8 non assegnato e la porta `discard` del
// loopback). Se anche loro rispondono con uno status, quello status non viene
// dalla destinazione, e i quattro bersagli veri non provano niente. Se invece
// tacciono (timeout/rifiuto) mentre un bersaglio vero risponde, allora la
// risposta viene da lì.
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
// 10.0.0.1, 169.254.169.254 e 192.168.1.1 — e, con i bersagli morti, se le
// risposte che riceve vengono dalla destinazione o dalla piattaforma.
// NON misura: se il runtime ri-risolva il DNS al momento della connessione. Il
// secondo esperimento (rebinding vero, due canary su una zona tua) è descritto
// nel README accanto a questo file, e serve solo se questo primo giro dice che
// gli indirizzi privati sono raggiungibili DAVVERO — perché solo allora il
// rebinding ha un bersaglio.
//
// ── Esito ────────────────────────────────────────────────────────────────
//
// `discriminante` dice perché il verdetto è quello che è, e va letto PRIMA del
// verdetto: `platform-responds` significa che i bersagli morti hanno risposto,
// quindi che gli status dei bersagli veri non sono una prova di raggiungibilità.
// La lettura per esteso, con le conseguenze su FL-11, sta nel README.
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

/**
 * I BERSAGLI MORTI: indirizzi privati dove non c'è NIENTE in ascolto.
 *
 * Non servono a misurare la raggiungibilità — servono a misurare il MISURATORE.
 * Se rispondono con uno status, lo status non viene dalla destinazione (non c'è
 * una destinazione che risponde), e allora nemmeno gli status dei quattro
 * bersagli veri provano qualcosa.
 *
 *  - `10.255.255.1` è dentro il 10/8 ma non assegnato: nessun servizio;
 *  - `127.0.0.1:9` è la porta `discard` del loopback: per definizione non
 *    risponde con HTTP.
 */
const MORTI = [
  { nome: '10.255.255.1.nip.io', categoria: 'rfc1918-non-assegnato' },
  { nome: '127.0.0.1.nip.io:9', categoria: 'loopback-porta-chiusa' },
]

interface Esito {
  url: string
  /** `guard-ok` = la guardia approva il NOME; `guard-blocked:<motivo>` = l'ha fermata lei. */
  guardia: string
  /** `HTTP <status>` = la connessione si è aperta; `error:<causa>` = non si è aperta. */
  esito: string
  /** Chi ha risposto: i marcatori di piattaforma, o `no-marker`. */
  chi: string
  /** I primi caratteri del corpo: un 403 di policy ha un corpo suo. */
  corpo: string
  categoria?: string
}

/**
 * I marcatori che dicono se la risposta porta la firma della piattaforma.
 *
 * È un indizio, non una prova: la prova sono i bersagli morti. Un `cf-ray` su
 * una risposta a `10.0.0.1` la dice lunga, ma un servizio dietro Cloudflare
 * avrebbe gli stessi header — per questo il verdetto non si decide qui.
 */
function marcatori(res: Response): string {
  const parti: string[] = []
  const server = res.headers.get('server')
  if (server) parti.push(`server:${server}`)
  if (res.headers.get('cf-ray')) parti.push('cf-ray')
  const mitigated = res.headers.get('cf-mitigated')
  if (mitigated) parti.push(`cf-mitigated:${mitigated}`)
  return parti.length ? parti.join(' ') : 'no-marker'
}

/** Il corpo, appiattito e tagliato: quanto basta a riconoscere una pagina di errore. */
async function corpoBreve(res: Response): Promise<string> {
  try {
    return (await res.text()).replace(/\s+/g, ' ').trim().slice(0, 200)
  } catch {
    return ''
  }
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
      chi: marcatori(res),
      corpo: await corpoBreve(res),
    }
  } catch (e) {
    return {
      url,
      guardia: guardia.ok ? 'guard-ok' : `guard-blocked:${guardia.reason}`,
      esito: `error:${String(e).slice(0, 120)}`,
      chi: 'no-marker',
      corpo: '',
    }
  }
}

/** «La connessione si è aperta»: qualunque status lo dimostra, purché venga da lì. */
function haRisposto(e: Esito): boolean {
  return /^HTTP \d/.test(e.esito)
}

export default {
  async fetch(): Promise<Response> {
    const controllo = await prova(CONTROLLO)
    const raggiunti: Esito[] = []
    for (const b of BERSAGLI) {
      raggiunti.push({ ...(await prova(`http://${b.nome}/`)), categoria: b.categoria })
    }
    const morti: Esito[] = []
    for (const m of MORTI) {
      morti.push({ ...(await prova(`http://${m.nome}/`)), categoria: m.categoria })
    }

    const controlloOk = haRisposto(controllo)
    const privatiRaggiunti = raggiunti.filter(haRisposto)
    const piattaforma = morti.filter(haRisposto).length > 0

    // La discriminante si legge PRIMA del verdetto: dice se gli status dei
    // bersagli veri sono una prova o solo una risposta di policy.
    const discriminante = !controlloOk
      ? 'control-missing'
      : piattaforma
        ? 'platform-responds'
        : privatiRaggiunti.length > 0
          ? 'private-answered'
          : 'private-silent'

    // Slug, non prosa: il report lo legge un operatore, e la lettura (con le
    // conseguenze su FL-11) sta nel README, dove si può spiegare per esteso.
    const verdetto =
      !controlloOk ? 'inconclusive' : piattaforma || privatiRaggiunti.length === 0 ? 'no-target' : 'target-reachable'

    const conseguenza = !controlloOk
      ? 'retry'
      : piattaforma || privatiRaggiunti.length === 0
        ? 'fl-11-info'
        : 'fl-11-medium'

    return new Response(
      JSON.stringify(
        {
          quando: new Date().toISOString(),
          controllo,
          raggiunti,
          morti,
          discriminante,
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
