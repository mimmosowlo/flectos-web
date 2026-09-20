// Testo tradotto che contiene elementi inline.
//
// Il problema: «<NIP-17> per i messaggi diretti, <NIP-44> per il contenuto» ha
// due elementi React DENTRO la frase. La soluzione ovvia — spezzare la frase in
// tre chiavi e concatenarle nel JSX — è quella che il glossario vieta (§7):
//
//   {t('crypto.a')}<Code>NIP-17</Code>{t('crypto.b')}<Code>NIP-44</Code>{t('crypto.c')}
//
// Congela l'ordine delle parole. In una lingua che mette i NIP in fondo alla
// frase, o che li elenca in ordine diverso, il traduttore non può farci niente:
// le chiavi sono nell'ordine sbagliato e non si toccano.
//
// Qui invece la frase resta UNA chiave e l'elemento si marca nel testo:
//
//   'landing.under.crypto.body': '[[NIP-17]] for direct messages, [[NIP-44]] ...'
//   <Trans k="landing.under.crypto.body" code={Code} />
//
// ── Due forme, e perché ─────────────────────────────────────────────────────
//
// `[[testo]]` è la forma SENZA TIPO: rende con il componente passato a `code`.
// Copre la grande maggioranza dei casi, dove in una frase c'è un solo genere di
// elemento. È la forma che esiste da quando `Trans` è nato.
//
// `[[nome]]testo[[/nome]]` è la forma TIPIZZATA, e serve quando in una sola
// frase convivono elementi diversi — per esempio un grassetto e un frammento
// monospace:
//
//   'chat.newChat.example': 'Send to [[b]]npub[[/b]], e.g. [[m]]nome@dominio.it[[/m]]'
//   <Trans k="chat.newChat.example" components={{ b: Strong, m: Mono }} />
//
// Non sono due sintassi per la stessa cosa: la seconda è la prima con un tipo
// esplicito, e la prima resta come caso predefinito. L'alternativa — estendere
// solo la forma tipizzata e riscrivere i ~30 marcatori già in uso — avrebbe
// toccato file già tradotti e verificati per un guadagno solo estetico.
//
// Il prezzo di avere i marcatori nel testo è che il vincolo non lo controlla più
// il compilatore: `dizionari.test.ts` verifica che ogni lingua abbia lo stesso
// numero di marcatori della lingua di riferimento.
import type { ComponentType, ReactNode } from 'react'
import { useTranslation } from './index'
import type { TranslationKey, TranslationVars } from './index'

/**
 * Un tratto marcato: prima la forma TIPIZZATA `[[nome]]…[[/nome]]`, poi quella
 * senza tipo `[[…]]`.
 *
 * L'ordine delle alternative conta. Con l'untyped per primo, `[[b]]x[[/b]]`
 * verrebbe letto come un tratto senza tipo che finisce alla prima `]]`, e il
 * testo a schermo sarebbe `x[[/b]]`. La forma tipizzata deve avere la prima
 * possibilità.
 *
 * Il backreference `\1` impone che la chiusura porti lo STESSO nome
 * dell'apertura: `[[b]]x[[/m]]` non è un tratto tipizzato.
 *
 * Il lookahead `(?!\/)` sulla seconda alternativa esclude che un marcatore di
 * CHIUSURA spaiato venga letto come un tratto senza tipo: `[[/m]]` senza la sua
 * apertura resta testo letterale, e a schermo si vede. Senza, si renderebbe come
 * un elemento che contiene `/m`.
 *
 * `+?` e non `*?`: `[[]]` non è un marcatore, e non deve diventare un elemento
 * vuoto.
 *
 * Nessun annidamento: `[[b]]a[[m]]b[[/m]]c[[/b]]` non è supportato, e il
 * backreference lo rende evidente invece di produrre un albero sbagliato in
 * silenzio. Non serve, e un parser ricorsivo sarebbe codice che nessuno legge
 * per un caso che non esiste.
 */
const TRATTO = /\[\[(\w+)\]\]([\s\S]+?)\[\[\/\1\]\]|\[\[(?!\/)([\s\S]+?)\]\]/g

/**
 * I nomi dei marcatori di un testo, nell'ordine in cui compaiono.
 *
 * `''` per un tratto senza tipo. Serve al test di parità dei dizionari: due
 * lingue possono avere lo stesso NUMERO di marcatori e averli di tipo diverso
 * (`[[b]]` contro `[[m]]`), e il conteggio da solo non lo vede.
 */
export function nomiMarcatori(testo: string): string[] {
  return spezzaPezzi(testo)
    .filter((p) => p.marcato)
    .map((p) => p.nome ?? '')
}

/** Un pezzo di frase: testo semplice, oppure un tratto da rendere con un componente. */
export interface Pezzo {
  /** `null` = tratto senza tipo: si rende con il componente `code`. */
  nome: string | null
  /** `true` = è un tratto marcato, `false` = è testo semplice. */
  marcato: boolean
  testo: string
}

/**
 * Spezza un testo nei suoi pezzi.
 *
 * Esportata per poterla testare senza montare React: è la parte che può
 * sbagliare (indici pari/dispari, marcatori annidati, marcatori non chiusi), e
 * non ha niente a che vedere con il rendering.
 */
export function spezzaPezzi(testo: string): Pezzo[] {
  const pezzi: Pezzo[] = []
  let ultimo = 0
  for (const m of testo.matchAll(TRATTO)) {
    if (m.index > ultimo) {
      pezzi.push({ nome: null, marcato: false, testo: testo.slice(ultimo, m.index) })
    }
    if (m[1] !== undefined) {
      pezzi.push({ nome: m[1], marcato: true, testo: m[2] })
    } else {
      pezzi.push({ nome: null, marcato: true, testo: m[3] })
    }
    ultimo = m.index + m[0].length
  }
  if (ultimo < testo.length) {
    pezzi.push({ nome: null, marcato: false, testo: testo.slice(ultimo) })
  }
  return pezzi.filter((p) => p.testo !== '')
}

export function Trans({
  k,
  vars,
  code: Code,
  components = {},
}: {
  k: TranslationKey
  vars?: TranslationVars
  /** Componente per i tratti SENZA tipo (`[[così]]`). */
  code?: ComponentType<{ children: ReactNode }>
  /** Componenti per i tratti TIPIZZATI (`[[nome]]così[[/nome]]`). */
  components?: Record<string, ComponentType<{ children: ReactNode }>>
}) {
  const { t } = useTranslation()
  const testo = t(k, vars)

  return (
    <>
      {spezzaPezzi(testo).map((pezzo, i) => {
        if (!pezzo.marcato) return <span key={i}>{pezzo.testo}</span>
        const Componente = pezzo.nome ? components[pezzo.nome] : Code
        // Un nome di componente non dichiarato lascia il testo senza elemento
        // invece di sparire: a schermo si legge la frase, e il marcatore è
        // comunque intercettato dal test di parità.
        if (!Componente) return <span key={i}>{pezzo.testo}</span>
        return <Componente key={i}>{pezzo.testo}</Componente>
      })}
    </>
  )
}
