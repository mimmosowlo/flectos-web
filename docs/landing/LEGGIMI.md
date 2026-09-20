# Landing pubblica, audit, mockup e verifica

L'analisi della homepage servita su `/`, cinque varianti statiche per confrontare le leve dell'identità visiva, e lo script che rimisure il risultato sul sito vero.

**Stato:** le varianti D/E sono state **applicate** a `src/components/landing/LandingPage.tsx` (+ i token in `tailwind.config.ts`). I file `variante-*.html` restano come riferimento storico del confronto: **non sono il prodotto**, sono HTML statici apribili con un doppio clic.

## Cosa c'è

| File | Cosa mostra |
|---|---|
| `confronto.html` | le cinque varianti di forma, desktop (1280px) e telefono (390px) affiancati |
| `variante-oggi.html` | la pagina attuale, riprodotta fedelmente (nessuna leva applicata) |
| `variante-a.html` | **Gerarchia e contenimento**: leve 1 · 2 · 3 · 5 · 10 |
| `variante-b.html` | **Spina dorsale e respiro**, A + leve 7 · 8 |
| `variante-c.html` | **Tipografia e densità**, A + leve 10 · 12 |
| `variante-d.html` | **La proposta**, C + banda della B + leve 6 · 9 · 11 + i testi nel registro assertivo |
| `variante-e.html` | **La pagina completa**, la D più le sezioni scelte: Funzioni, Sotto il cofano, Dove passano i messaggi, A che punto siamo, Domande scomode, Sostegno, footer |
| `AUDIT-landing-ui-ux-2026-09-15.md` | l'analisi che sta a monte: misure, contrasti, peso, difetti trovati |
| `schermate/` | le immagini in PNG (non versionate: si rigenerano) |
| `varianti.css` | tutto lo stile condiviso; le varianti sovrascrivono solo le leve indicate |
| `genera.mjs` | rigenera gli HTML + `confronto.html` da un unico modello |
| `scherma.mjs` | rigenera gli screenshot dei mockup con Playwright |
| `copertina.mjs` | **rigenera `public/og-cover.png`** dalla landing (marchio, font, gradienti, token) e ne misura margini e contrasti |
| `verifica-sito.mjs` | **rimisura la landing vera**: overflow, posizione della CTA, tap target, contrasti, errori di console |

## Come si rigenerano

```bash
node docs/landing/genera.mjs     # gli HTML dei mockup
node docs/landing/scherma.mjs    # gli screenshot dei mockup (richiede Playwright, già in devDependencies)
node docs/landing/copertina.mjs  # public/og-cover.png (anteprima del link condiviso)
```

Tutti usano percorsi relativi allo script: si lanciano dalla radice del repo o da qualunque altra cartella. Font e logo **non sono copiati**: `varianti.css` punta a `public/fonts/` e gli HTML a `src/assets/logo.svg`, così c'è una sola copia di ciascun asset nel repo.

## La copertina Open Graph

`public/og-cover.png` non è disegnata a mano: è la landing resa a 1200×630. Marchio (`logo.svg`), font (i quattro pesi di Inter in `public/fonts/`), gradiente (`.dark .hero-glow` di `src/index.css`) e colori (i token `landing.*` di `tailwind.config.ts`) vengono dal prodotto. Se cambia uno di quelli, si rilancia `copertina.mjs` e la cover torna coerente, non è un PNG opaco da ritoccare.

```bash
node docs/landing/copertina.mjs           # scrive public/og-cover.png
node docs/landing/copertina.mjs --prova   # scrive solo in schermate/, non tocca public/
```

Lo script **misura** invece di lasciar decidere l'occhio:

- **margine del contenuto dal bordo**, elemento per elemento, misurato sul DOM (soglia 4% del lato corto). Gli elementi decorativi escono dai bordi di proposito e con `overflow:hidden` vengono tagliati; un controllo sui pixel non li distinguerebbe dal testo.
- **contrasti calcolati sui pixel del PNG**, con soglia di Otsu. Il metodo di `verifica-sito.mjs` legge `background-color`, che qui è trasparente perché lo sfondo è un gradiente: con una soglia percentuale fissa i pixel di antialias entrano nell'inchiostro e il contrasto risulta inventato (misurato: 5,48:1 invece di 18,72:1). Otsu riproduce il colore scritto nel CSS.
- **il viola del titolo** è misurato a parte: il titolo ha due colori e una misura sola per tutta la fascia riporterebbe sempre il bianco. È il colore più debole della cover (**5,15:1**).

Il peso è **~200 KiB**; è lo stesso rapporto dell'`og-cover.png` precedente (81,8 KiB, ma con metà immagine vuota). Scendere a ~67 KiB è possibile ricomprimendo la palette, ma `pngjs` e `sharp` non sono dichiarati in `package.json` (arrivano con Playwright e Vite): la scelta è aperta e non è stata presa.

## Come si verifica la landing vera

```bash
npx vite --port 5177 &
node docs/landing/verifica-sito.mjs http://127.0.0.1:5177/
```

Cinque viste (1440 chiaro/scuro, 390 chiaro/scuro, 320 chiaro) e per ognuna: overflow orizzontale, dove cade la CTA dell'hero rispetto alla piega, tap target sotto i 44px, contrasti calcolati, errori di console, richieste fallite. Gli screenshot finiscono in `schermate/sito-*.png`.

I contrasti su sfondi **a gradiente** risultano falsati verso il basso (il rilevatore legge `background-color`, non `background-image`): le pillole viola sono verificate a mano e documentate nel componente.

## Le leve, in breve

1. elementi sopra la piega · 2. scala del titolo · 3. gradiente nel titolo · 4. colori · 5. ruolo del viola · 6. motivo orbitale · 7. superfici e profondità · 8. layout · 9. movimento · 10. tipografia · 11. tema di partenza · 12. densità.

La leva **4 (secondo colore funzionale) non è rappresentata**: è l'unica rimasta fuori.

## Note

- Le varianti **OGGI, A, B e C usano i testi attuali**: servono a confrontare la forma. Solo **D ed E** hanno i testi riscritti.
- Nella parte alta di ogni variante c'è una barra nera con nome e leve: serve al confronto, non fa parte della pagina.
- Il **movimento leggero** della D e della E non si vede negli screenshot: va guardato aprendo il file e scorrendo. Chi ha "riduci animazioni" attivo nel sistema lo vede subito fermo.
- In D ed E il pulsante donazioni è fuori dall'header su schermo stretto: con "Inizia gratis" al posto di "Accedi" i quattro elementi non entrano in 390px, il pulsante veniva tagliato dal bordo (verificato, poi corretto).
- **Applicato al sito** (2026-09-15): `LandingPage.tsx` e i token in `tailwind.config.ts`. Misure dopo l'applicazione: nessun overflow a 1440/390/320, nessun tap target sotto i 44px, nessun errore di console, nessuna richiesta fallita.
- Header a 320px: da 0px di distanza fra marchio e primo controllo (sembravano sovrapposti) a **89px**, nascondendo il wordmark sotto i 360px. Il nome accessibile del link è su `aria-label`, così resta anche quando il testo sparisce.
- La CTA dell'hero su schermo piccolo è ancora **sotto la piega** (a 320x568 cade a y=800): è la leva B4, che non è stata scelta. Il mockup e il sito si comportano allo stesso modo di proposito.
- La pagina mobile passa da ~3.400px a ~7.500px di altezza: è il costo delle sette sezioni. Se serve accorciare, il taglio va deciso, non improvvisato.
