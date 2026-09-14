# Mockup landing — varianti sull'identità visiva (leve A1)

Quattro versioni della stessa pagina per confrontare le leve visive, più la pagina completa. **Non sono il prodotto**: sono file HTML statici, autonomi, apribili con un doppio clic. Non toccano il codice dell'app: nessun file in `src/` o `functions/` è stato modificato.

## Cosa c'è

| File | Cosa mostra |
|---|---|
| `confronto.html` | le cinque varianti di forma, desktop (1280px) e telefono (390px) affiancati |
| `variante-oggi.html` | la pagina attuale, riprodotta fedelmente (nessuna leva applicata) |
| `variante-a.html` | **Gerarchia e contenimento** — leve 1 · 2 · 3 · 5 · 10 |
| `variante-b.html` | **Spina dorsale e respiro** — A + leve 7 · 8 |
| `variante-c.html` | **Tipografia e densità** — A + leve 10 · 12 |
| `variante-d.html` | **La proposta** — C + banda della B + leve 6 · 9 · 11 + i testi nel registro assertivo |
| `variante-e.html` | **La pagina completa** — la D più le sezioni scelte: Funzioni, Sotto il cofano, Dove passano i messaggi, A che punto siamo, Domande scomode, Sostegno, footer |
| `AUDIT-landing-ui-ux-2026-09-15.md` | l'analisi che sta a monte: misure, contrasti, peso, difetti trovati |
| `schermate/` | le immagini in PNG (non versionate: si rigenerano) |
| `varianti.css` | tutto lo stile condiviso; le varianti sovrascrivono solo le leve indicate |
| `genera.mjs` | rigenera gli HTML + `confronto.html` da un unico modello |
| `scherma.mjs` | rigenera gli screenshot con Playwright |

## Come si rigenerano

```bash
node docs/landing/genera.mjs     # gli HTML
node docs/landing/scherma.mjs    # gli screenshot (richiede Playwright, già in devDependencies)
```

Entrambi usano percorsi relativi allo script: si lanciano dalla radice del repo o da qualunque altra cartella. Font e logo **non sono copiati**: `varianti.css` punta a `public/fonts/` e gli HTML a `src/assets/logo.svg`, così c'è una sola copia di ciascun asset nel repo.

## Le leve, in breve

1. elementi sopra la piega · 2. scala del titolo · 3. gradiente nel titolo · 4. colori · 5. ruolo del viola · 6. motivo orbitale · 7. superfici e profondità · 8. layout · 9. movimento · 10. tipografia · 11. tema di partenza · 12. densità.

La leva **4 (secondo colore funzionale) non è rappresentata**: è l'unica rimasta fuori.

## Note

- Le varianti **OGGI, A, B e C usano i testi attuali**: servono a confrontare la forma. Solo **D ed E** hanno i testi riscritti.
- Nella parte alta di ogni variante c'è una barra nera con nome e leve: serve al confronto, non fa parte della pagina.
- Il **movimento leggero** della D e della E non si vede negli screenshot: va guardato aprendo il file e scorrendo. Chi ha "riduci animazioni" attivo nel sistema lo vede subito fermo.
- In D ed E il pulsante donazioni è fuori dall'header su schermo stretto: con "Inizia gratis" al posto di "Accedi" i quattro elementi non entrano in 390px — il pulsante veniva tagliato dal bordo (verificato, poi corretto).
- **Niente di tutto questo è applicato al sito**: `src/components/landing/LandingPage.tsx` è invariato.
