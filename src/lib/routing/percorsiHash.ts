// I percorsi che esistono anche in forma di PATH, non solo di frammento.
//
// L'app instrada con HashRouter: le rotte vivono dopo il `#`. Ma i link che
// escono di qui — una mail, una scheda di uno store, il campo `Policy` di
// `security.txt` — si scrivono nella forma con path (`/privacy`), ed e' la
// forma che qualcun altro copia e pubblica. Per questo l'elenco esiste due
// volte:
//
//   - `public/_redirects` dice a Cloudflare Pages di servire `index.html` con
//     200 per quei percorsi (senza, sarebbe 404);
//   - questo elenco dice a `main.tsx` di riscrivere la URL nella forma con
//     hash prima del render (senza, HashRouter troverebbe il frammento vuoto e
//     mostrerebbe la home).
//
// SERVONO ENTRAMBI, e finche' erano due elenchi scritti a mano hanno fatto
// quello che fanno due elenchi scritti a mano: `/security` stava nel primo e
// non nel secondo, quindi `flectos.com/security` rispondeva 200 e mostrava la
// chat. Il guasto non si vedeva da nessuna parte — nessun errore, nessun 404 —
// e viveva sull'unico percorso che `security.txt` pubblica a chi cerca come
// segnalare una vulnerabilita'.
//
// Sta in un file suo, e non dentro `main.tsx`, per una ragione sola: cosi' un
// test puo' importarlo e confrontarlo con `_redirects`. `main.tsx` monta React
// al momento dell'import, quindi da un test non si legge.

/**
 * I percorsi da riscrivere nella forma con hash.
 *
 * Chi finisce con `/` e' un PREFISSO: `/s/` copre `/s/<sha>`, perche' quella
 * rotta ha un parametro. Gli altri sono percorsi esatti (o con sottopercorsi,
 * vedi `combacia`).
 */
export const PERCORSI_HASH = [
  '/login',
  '/drive',
  '/group/join',
  '/nip05',
  '/admin/reminders',
  '/privacy',
  '/terms',
  '/security',
  '/how-it-works',
  '/beta',
  '/desktop-passkey',
  '/s/',
  '/c/',
] as const

/**
 * `true` se il percorso del documento va riscritto come frammento.
 *
 * Un percorso combacia se e' identico a una voce, oppure se le sta SOTTO
 * (`/drive/qualcosa`). Il confronto aggiunge la barra prima di confrontare, e
 * non e' un dettaglio: senza, `/nip05-truffa` combacerebbe con `/nip05` e
 * verrebbe riscritto in un frammento che nessuna rotta conosce.
 */
export function combacia(percorso: string): boolean {
  return PERCORSI_HASH.some((r) =>
    r.endsWith('/') ? percorso.startsWith(r) : percorso === r || percorso.startsWith(`${r}/`),
  )
}
