// Rilevamento del cambio di identita' apparente di un contatto.
//
// Nome visualizzato, avatar e NIP-05 vengono tutti da un kind:0, cioe' da un
// dato che un relay puo' sostituire e che chi controlla un dominio puo' far
// verificare. Sono anche gli unici appigli con cui una persona riconosce
// un'altra dentro l'app. Se cambiano tutti insieme, o cambiano in modo da
// somigliare a qualcun altro, l'utente non ha modo di accorgersene: la
// conversazione continua con lo stesso identificatore, e i messaggi restano
// perfettamente cifrati, verso chi ha preso il posto.
//
// Il numero di sicurezza (safetyNumber.ts) e' il rimedio quando l'utente
// sospetta. Questo modulo serve a dargli il motivo di sospettare.
//
// Funzione PURA: decide soltanto se un cambiamento merita di essere mostrato.
// Chi la chiama si occupa di ricordarlo e di mostrarlo.

import { t, type TranslationKey } from '../../i18n'

/** Il campo che e' cambiato. `nome` copre sia `name` che `display_name`. */
export type CampoIdentita = 'nome' | 'foto' | 'nip05'

export interface CambioIdentita {
  campo: CampoIdentita
  prima: string
  dopo: string
}

/** Nome mostrato all'utente per un profilo, con la stessa priorita' della UI. */
function nomeVisibile(p: { display_name?: string; name?: string } | null | undefined): string {
  return (p?.display_name || p?.name || '').trim()
}

function testo(v: string | undefined): string {
  return (v ?? '').trim()
}

/**
 * Confronta il profilo in cache con quello appena arrivato.
 *
 * Restituisce solo i cambiamenti che l'utente aveva gia' visto cambiare da
 * qualcosa a qualcos'altro. In particolare NON segnala:
 *
 *  - la prima comparsa di un valore (`'' -> "Alice"`): e' il caricamento
 *    iniziale, non un cambio di identita', e segnalarlo insegnerebbe a
 *    ignorare l'avviso;
 *  - la scomparsa di un valore (`"Alice" -> ''`): capita quando un relay
 *    risponde con un kind:0 parziale o piu' vecchio, ed e' rumore;
 *  - le differenze di soli spazi o maiuscole nel nome.
 *
 * L'ultimo punto e' una scelta prudente e non ovvia: "alice" e "Alice" sono
 * visivamente equivalenti e segnalarli sarebbe rumore, ma un attaccante puo'
 * usare caratteri che SEMBRANO uguali senza esserlo. Quelli qui risultano
 * diversi, quindi vengono segnalati, ed e' giusto cosi'.
 */
export function rilevaCambioIdentita(
  precedente: { display_name?: string; name?: string; picture?: string; nip05?: string } | null | undefined,
  nuovo: { display_name?: string; name?: string; picture?: string; nip05?: string },
): CambioIdentita[] {
  if (!precedente) return []
  const out: CambioIdentita[] = []

  const nomePrima = nomeVisibile(precedente)
  const nomeDopo = nomeVisibile(nuovo)
  if (nomePrima && nomeDopo && nomePrima.toLowerCase() !== nomeDopo.toLowerCase()) {
    out.push({ campo: 'nome', prima: nomePrima, dopo: nomeDopo })
  }

  const fotoPrima = testo(precedente.picture)
  const fotoDopo = testo(nuovo.picture)
  if (fotoPrima && fotoDopo && fotoPrima !== fotoDopo) {
    out.push({ campo: 'foto', prima: fotoPrima, dopo: fotoDopo })
  }

  // Il NIP-05 e' l'appiglio che sembra piu' autorevole degli altri, ha una
  // spunta, e proprio per questo un suo cambio va detto.
  const nip05Prima = testo(precedente.nip05).toLowerCase()
  const nip05Dopo = testo(nuovo.nip05).toLowerCase()
  if (nip05Prima && nip05Dopo && nip05Prima !== nip05Dopo) {
    out.push({ campo: 'nip05', prima: testo(precedente.nip05), dopo: testo(nuovo.nip05) })
  }

  return out
}

/** I nomi dei campi, come chiavi di dizionario. */
const NOME_CAMPO: Record<CampoIdentita, TranslationKey> = {
  nome: 'identity.field.nome',
  foto: 'identity.field.foto',
  nip05: 'identity.field.nip05',
}

/** La descrizione di un cambio, come CHIAVI e non come frase già composta. */
export interface CambioDescritto {
  /** Le chiavi dei campi cambiati, nell'ordine in cui vanno elencati. */
  campi: TranslationKey[]
  /** Quanti campi: decide la forma plurale e l'accordo del verbo. */
  count: number
}

/**
 * Descrive il cambio in forma STRUTTURATA.
 *
 * Restituisce chiavi e non testo, per due ragioni. La prima è che questa
 * funzione è pura e non deve dipendere dalla lingua per essere verificabile:
 * un test che confronta una frase italiana si rompe a ogni ritocco di copy,
 * anche quando il comportamento è rimasto giusto. La seconda è che chi mostra
 * la frase la compone con `t()` al momento del render, così segue la lingua
 * corrente invece di quella attiva quando il cambio è stato rilevato.
 */
export function descriviCambioStrutturato(cambi: CambioIdentita[]): CambioDescritto | null {
  if (cambi.length === 0) return null
  return { campi: cambi.map((c) => NOME_CAMPO[c.campo]), count: cambi.length }
}

/** Unisce i nomi dei campi con la congiunzione della lingua corrente. */
function unisciCampi(campi: TranslationKey[]): string {
  const nomi = campi.map((k) => t(k))
  if (nomi.length === 1) return nomi[0]
  const ultimo = nomi[nomi.length - 1]
  return `${nomi.slice(0, -1).join(', ')}${t('identity.change.and')}${ultimo}`
}

/** Frase pronta per la UI, composta alla chiamata nella lingua corrente. */
export function descriviCambio(cambi: CambioIdentita[]): string {
  const d = descriviCambioStrutturato(cambi)
  if (!d) return ''
  return t('identity.change', { count: d.count, fields: unisciCampi(d.campi) })
}
