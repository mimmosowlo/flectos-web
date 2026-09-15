# Audit UI/UX — Homepage pubblica di Flectos

**Data:** 15 settembre 2026
**Ambito:** pagina pubblica servita su `/` ai visitatori non autenticati
**File analizzato:** `Sito web/flectos-web-0.1.0.e/src/components/landing/LandingPage.tsx` (293 righe), `index.html`, `src/index.css`, `tailwind.config.ts`, `vite.config.ts`, asset in `public/`
**Metodo:** lettura del codice + build di produzione + misura in Chromium (Playwright) a 1440×900, 390×844, 320×568, tema chiaro e scuro, rete simulata 1,6 Mbps e CPU rallentata 4×. Le schermate citate sono nella cartella `audit-landing-2026-09-15/`.

---

## 0. Verdetto in 6 numeri

| Misura | Valore rilevato | Riferimento |
|---|---|---|
| Peso del primo caricamento (critical path) | **718 KiB** — di cui **463 KiB di font** e 241 KiB di JS | target sano < 300 KiB |
| Precaching del service worker al primo accesso | **~2,0 MB / 45 file** → costo primo accesso ≈ **2,7 MB** | un visitatore che rimbalza paga 2,7 MB |
| First Contentful Paint (1,6 Mbps, CPU 4×) | **1,83 s** | buono < 1,8 s, da migliorare |
| Tap target nell'header | **36×36 px** (toggle tema), 78×36 (Accedi) | Apple HIG: 44×44 pt |
| Contrasto bordo del pulsante secondario | **1,24:1** (chiaro) / 1,27:1 (scuro) | WCAG 1.4.11 richiede ≥ 3:1 |
| Link in pagina che oggi rispondono **404** | **2** (APK Android, Codice sorgente) | — |

**Giudizio sintetico.** L'estetica è già buona e la scelta "zero terze parti, CSP stretta, font self-hosted" è coerente col posizionamento privacy in modo raro e prezioso. Il problema non è il *look*: è che la pagina (a) non regge la promessa su mobile, (b) racconta un quinto del prodotto, (c) non offre nessuna prova e non risponde a nessuna obiezione, (d) parte con 2,7 MB e 460 KiB di font per dire quattro frasi. Come vetrina di acquisizione, oggi converte molto meno di quello che potrebbe.

---

## 1. Cosa funziona — da non toccare

1. **Impianto visivo coerente** chiaro/scuro con due mood distinti (chiaro "umano", scuro "orbitale") e un solo linguaggio di componenti. Il restyle di `60f9dbb` ha pagato.
2. **Privacy nell'infrastruttura, non solo nella copy:** nessun asset/font/script di terze parti, CSP stretta, font self-hosted, nessun analytics o cookie (verificato: zero occorrenze di gtag/plausible/umami/document.cookie nel codice). È un argomento di vendita **verificabile** che la pagina però non usa.
3. **Accessibilità di base già curata:** skip-link funzionante, `aria-labelledby` sulle sezioni, `aria-hidden` sugli elementi decorativi (orbite, mock), gerarchia `h1 → h2 → h3` corretta, `<ol>/<li>` per i passi, `prefers-reduced-motion` rispettato globalmente, `:focus-visible` con anello viola coerente.
4. **Mock del telefono in DOM puro:** nessuna immagine da scaricare, `aria-hidden`, zero dati reali. Scelta ottima.
5. **Anti-FOUC reale:** `theme-init.js` in `<head>` + `html.dark body` applicato prima del paint. Verificato: nessun flash bianco in tema scuro.
6. **Funnel senza attriti inutili:** nessun form, nessuna email, nessuna registrazione prima di entrare.

---

## 2. P0 — Da sistemare prima di qualunque promozione

### P0-1 · Due link in pagina sono morti (404 verificati oggi)
`ANDROID_APK_URL` e `REPO_URL` puntano a repository **privati**: oggi `https://github.com/mimmosowlo/flectos-android/releases/latest` e `.../flectos-web` rispondono **404** (verificato con richiesta diretta). Il CTA testuale "scarica l'app per Android" è dentro una delle 6 card: è il punto in cui il visitatore più motivato clicca e trova un errore GitHub.

Il commento nel codice (`"questi link daranno 404 fino a quel momento (scelta consapevole)"`) è onesto ma vale solo finché la pagina non viene promossa. Prima della promozione:

- o i repo diventano pubblici (e allora il link è un punto di forza),
- o il CTA diventa uno stato "In arrivo" con raccolta di interesse (es. link a `@flectos.com` su Nostr / lista),
- o la card perde il link.

### P0-2 · Il `<title>` è "FLECTOS" e basta
`index.html` riga finale: `<title>FLECTOS</title>`. Su Google e nelle anteprime di link (WhatsApp, Telegram, X) il risultato è il solo nome del brand. La description è buona ma non sostituisce il titolo. Fix immediato (10 minuti):

```html
<title>Flectos — Messaggistica privata e cifrata, senza account né numero</title>
<meta property="og:title" content="Flectos — Messaggistica privata, senza account e senza numero" />
<meta property="og:locale" content="it_IT" />
```
Nota: `og:title` oggi è **"FLECTOS"**, quindi ogni condivisione del link in chat — il canale di crescita naturale di un'app di messaggistica — spreca l'unica riga di testo disponibile.

### P0-3 · A 320 px l'header si rompe
Misurato a 320 px: il logo `FLECTOS` termina a **x=128**, il toggle tema inizia a **x=128**: gap 0. Il risultato visivo (schermata `mobile-small-viewport.png`) è l'icona luna che si sovrappone alla "S" del wordmark. Causa: il gruppo di destra (toggle 36 + gap 8 + Sostieni 42 + gap 8 + Accedi 78 = 172 px) + logo (108) + padding (40) = esattamente 320, senza respiro.

Fix: sotto `sm:` nascondere il wordmark (`hidden sm:inline`) **oppure** togliere "Sostieni" dall'header mobile (vedi P1-8). Da verificare a 320 e 360 px.

### P0-4 · La copy promette più di quanto il prodotto faccia
Due affermazioni non sono difendibili, e sono contraddette dalla documentazione interna di Flectos stessa (`public/llms.txt`, che dice correttamente che il tag `p` del gift wrap NIP-59 viaggia in chiaro):

- card "Cifratura end-to-end": *"Nemmeno i relay vedono il contenuto **o chi parla con chi**"*
- step 3 di "Come funziona": *"**Anche i metadati sono protetti**"*

Per un prodotto privacy questo è il rischio peggiore: se un utente tecnico verifica (e con Nostr lo farà) e scopre che il claim è gonfiato, perde fiducia in *tutto* il resto. In più, in Italia, i claim sulla riservatezza sono materia sensibile (pratiche commerciali scorrette).

Fix: dire l'esatto e renderlo un vanto. Es. *"I relay consegnano i messaggi senza poterli leggere. Il destinatario resta visibile a chi gestisce il relay: per questo offriamo un inbox personale che lo nasconde."* → link a una pagina "Cosa vedono davvero i relay". La precisione qui **converte**, non indebolisce.

> **Regola per i testi pubblici (imposta dal committente il 15/09).** Le chiamate si descrivono in un modo solo: **«chiamate vocali e video tramite WebRTC, cifrate da un capo all'altro»**. Nessun riferimento a STUN, TURN, relay, server di appoggio, ICE, NAT, indirizzi IP, né a percentuali di riuscita: non aiutano un visitatore a decidere e invecchiano al primo cambio di configurazione. Se il livello a pagamento va spiegato, si spiega in termini di servizio («chiamate senza limiti», «modalità che nasconde il tuo indirizzo di rete»), mai di infrastruttura. Vale per landing, meta description, structured data, mockup, `public/llms.txt` e FAQ.

### P0-5 · Il modello gratuito/pagato è invisibile — e con esso il suo punto di forza
> **Correzione del 15/09 dopo il confronto con il committente.** La prima stesura di questo punto era imprecisa: l'ho scritta assumendo un paywall chiuso. Il modello reale, verificato in `functions/lib/pay/services.ts` e in `src/store/settingsStore.ts`, è **interoperabile**: i servizi a pagamento sono opzionali e l'utente può puntare a un server Blossom qualsiasi (anche proprio) dentro Flectos — nessun vendor lock-in. La conclusione resta, ma cambia di segno: non è "dichiarate il paywall per non ingannare", è **"state nascondendo il vostro argomento di vendita migliore"**.

Il prodotto ha servizi a pagamento reali (`entitlements`: `blossom`, `inbox`, `push`, `calls`, più i nomi NIP-05 su tabella separata) e un modale di upgrade globale. La landing non ne parla: lo structured data dichiara `"isAccessibleForFree": true` senza spiegare il confine.

Due conseguenze, in ordine di gravità:

1. **Si perde il differenziatore.** "Puoi usare il tuo server, o quello di chiunque altro: i tuoi file sono tuoi e li porti dove vuoi" è esattamente l'argomento che un pubblico attento alla privacy vuole sentire — e che nessun concorrente centralizzato può replicare. Oggi non c'è.
2. **Il confine gratuito/pagato va detto con precisione, perché non è banale.** Verificato nel codice: il testo è sempre gratis (non passa da Blossom); il tier Blossom gratuito è simbolico (5 MB / 30 giorni, anti-Sybil); le chiamate vocali e video tramite WebRTC sono cifrate da un capo all'altro e non si pagano, mentre per le reti in cui i due dispositivi non riescono a collegarsi direttamente l'operatore mette a disposizione un livello opzionale a pagamento; push è gratis in bundle con qualsiasi servizio pagante. Scrivere "chiamate sempre gratis" tout court sarebbe **un secondo claim gonfiato**, dello stesso tipo di quelli del P0-4.

> **Qui c'era un numero, e non c'è più.** La prima stesura diceva che le chiamate senza quel livello funzionano in "circa l'80% dei casi": era dedotto da un commento nel codice, non misurato. Il 14 settembre è stato trovato e corretto un difetto per cui, sulle reti che intercettano il DNS, la raccolta dei candidati ICE non produceva alcun indirizzo pubblico e le chiamate non si agganciavano: **la percentuale reale non è nota**. Non usare quel dato e non sostituirlo con una stima.

Fix: **una fascia prezzi in homepage** + una pagina `/pricing`. Vedi la sezione 6 per il copy proposto, con la formula che copre sia il pubblico ampio sia quello tecnico.

---

## 3. P1 — Alto impatto sulla conversione

### P1-1 · Su mobile la prima schermata è un'illustrazione, non la promessa
Il layout usa `flex-col-reverse`: su mobile il mock del telefono viene **prima** di badge, titolo e CTA. Misure:

| Viewport | Dove cade il CTA "Inizia ora" | Esito |
|---|---|---|
| 390×844 | y = 777 su 844 | visibile ma con 19 px di margine: la piega taglia subito dopo |
| 320×568 | y = 806 su 568 | **238 px sotto la piega**; l'H1 "Parla libero," è tagliato a metà |

Cioè: su un telefono piccolo il primo schermo è **solo un finto telefono**. Nemmeno il titolo è leggibile. È il singolo difetto che più costa in conversione, perché la maggioranza del traffico da social/chat è mobile e di bassa attenzione.

Fix: su mobile mettere badge → H1 → sottotitolo → CTA → *poi* il mock (ridotto a ~160-180 px di larghezza o spostato in una sezione "guardalo in azione"), e mantenere la hero sotto i 100dvh.

### P1-2 · La pagina racconta un quinto del prodotto
Le 6 card coprono: cifratura, decentralizzazione, no-dati, chiavi, piattaforme, portabilità. Cioè 4 card su 6 sono "privacy" e 2 sono "contorno". **Non si menzionano da nessuna parte:**

- chat di gruppo
- chiamate voce e video (esistono: `src/lib/calls/`, NIP-AC)
- file e Drive condiviso (esiste: `DrivePage`, condivisione via link `/s/:sha`)
- backup e sincronizzazione tra dispositivi
- nomi `@flectos.com` (NIP-05)
- notifiche push, inbox relay, ricerca

Il visitatore legge "l'ennesimo messenger privato" invece di "**l'alternativa completa a WhatsApp che non chiede il numero di telefono**". Fix: ribilanciare — 3 card di *capacità* + 3 di *garanzie*, oppure una fascia "tutto quello che ti serve" con screenshot reali.

### P1-3 · Nessuna prova, nessuna obiezione affrontata
Zero social proof (utenti, recensioni, stampa, stelle GitHub, audit). Zero FAQ. Le obiezioni reali di chi arriva sono cinque, e la pagina non ne tocca nessuna:

1. *"Se perdo la chiave perdo tutto?"* → spiegare backup/passkey/recupero.
2. *"Chi paga i server? Qual è il modello?"* → vedi P0-5.
3. *"Posso scrivere a chi non usa Flectos?"* → no: dirlo prima, è un attrito reale.
4. *"È davvero privato o me lo devo fidare?"* → puntare a codice MIT, `/security`, audit, zero analytics.
5. *"Quanto costa?"*

Fix: 5-6 FAQ in fondo (con `FAQPage` nello structured data → occupano spazio in SERP) + una riga di trasparenza verificabile.

### P1-4 · Nessun confronto con l'alternativa
In questa nicchia il contenuto che converte di più è una tabella di confronto (WhatsApp / Telegram / Signal / Flectos) su 4 righe: *serve il numero? chi legge i metadati? chi può spegnere il servizio? posso usare la stessa identità altrove?* Fa due lavori: convince il visitatore e cattura le query SEO comparative ("alternativa privata a whatsapp").

### P1-5 · Tre etichette diverse per la stessa identica azione
`Accedi` (header) → `Inizia ora` (hero) → `Crea la tua identità` (chiusura). Tutte e tre portano a `/login`. In più **"Accedi" è gergo sbagliato** per un prodotto che non ha account: accedi *a cosa*, con *quale* credenziale?

Fix: una sola etichetta primaria — **"Crea la tua identità"** — ripetuta in hero e in chiusura; nel header, secondaria e contestuale: *"Hai già una chiave? Entra"*.

### P1-6 · Discontinuità landing → login
La landing promette "Crea la tua identità" / "Inizia ora"; lo schermo successivo (`funnel-login-mobile.png`) ha come CTA primaria **"Entra con passkey"** e relega **"Genera nuova identità"** in fondo, sotto un selettore a 4 tab (Nuova / Chiave / Estensione / Remoto) e due accordion. Il visitatore deve *ritrovare* l'azione che aveva appena scelto.

Fix: passare l'intenzione (es. `/login?intent=new`), aprire direttamente il tab "Nuova" con evidenza, e usare le stesse parole della landing. È il punto in cui si perde più gente di quanto sembri: il salto di contesto è totale.

### P1-7 · Il gergo arriva prima del beneficio
In ordine di apparizione, prima ancora del titolo: *"Messaggistica cifrata su **Nostr**"*. Poi: *"rete di **relay** aperti"*, *"**NIP-17/NIP-44**"*, *"**npub**"*, *"**nsec**"*. Chi non è già nel giro non capisce **perché** dovrebbe usarla; chi è nel giro apprezza i dettagli ma non è il mercato di crescita.

Fix: beneficio in testa, tecnologia dopo. Badge → *"Le tue conversazioni, solo tue"*; il nome "Nostr" e i NIP in una sezione "sotto il cofano" (che è anche ottima SEO tecnica e ottimo contenuto per il pubblico crypto, che resta un segmento da servire — vedi domanda A).

### P1-8 · Si chiede una donazione prima di aver dato valore
"⚡ Sostieni" è la **seconda voce del header**, accanto a "Accedi", e su mobile diventa un fulmine senza etichetta (`sr-only`) accanto al titolo: per un nuovo arrivato è un simbolo indecifrabile. Chiedere soldi prima che l'utente abbia capito cosa ottiene è un classico anti-pattern di conversione.

Fix: togliere "Sostieni" dall'header (resta già nel footer) e rimetterlo in una sezione dedicata in fondo, dopo la CTA principale.

### P1-9 · SEO: SPA senza prerender, contenuto invisibile ai crawler
La landing è renderizzata da React: l'HTML servito contiene solo `<title>FLECTOS</title>` e le meta. Google esegue il JS, ma con ritardo, budget ridotto e nessuna garanzia sugli altri crawler. Per una pagina la cui unica funzione è farsi trovare, è un limite strutturale.

Fix pragmatico (Playwright è già una devDependency): **prerender statico della sola rotta `/`** in fase di build, iniettando l'HTML della landing dentro `#root`. Aggiungere poi `FAQPage` + `BreadcrumbList` allo structured data (oggi c'è solo `SoftwareApplication`), aggiornare `<lastmod>` del sitemap (fermo al 2026-06-22) e valutare una versione EN (Nostr è globale).

---

## 4. P2 — UI e accessibilità, con numeri

### P2-1 · Il pulsante secondario non ha un confine percepibile (WCAG 1.4.11)
`BTN_GHOST` usa `border-[#e6dcf7]` su sfondo `#faf7ff` → **1,24:1** (in dark, `#1f1f1f` su nero → 1,27:1). La norma chiede **3:1** per identificare il confine di un componente. Il pulsante "Come funziona" oggi si distingue dallo sfondo quasi solo per il testo.

Fix: portare il bordo a `border-primary/40` (≈3:1) o passare a un'outline con testo `text-primary` e bordo più marcato.

### P2-2 · La CTA primaria in chiaro è al limite
Bianco su gradiente `#7C3AED → #A855F7`: all'estremità chiara il contrasto è **3,96:1**, sotto la soglia AA di 4,5:1 per testo 16 px/500. Fix: chiudere il gradiente su `primary` (`#6B21A8` → 8,7:1) o portare il testo a 18 px/600 (testo grande: soglia 3:1).

### P2-3 · Titolo con gradiente
In chiaro l'estremità `#A855F7` su `#faf7ff` è **3,73:1**: passa perché il testo è grande (≥24 px bold), ma è il motivo per cui "invisibile" appare slavato. Non ridurne la dimensione.

### P2-4 · Tap target sotto le linee guida
Header: toggle tema 36×36, "Sostieni" 42×36, "Accedi" 78×36. Footer: link alti **20 px**, che a 320 px vanno su due righe. Fix: `h-11` sulle icone dell'header, `py-2` sui link del footer.

### P2-5 · Scala tipografica con un buco
Corpo delle card a 14 px (`text-sm`), sottotitolo hero a 18 px: manca il 16. Su mobile i paragrafi delle card sono faticosi. Fix: 15-16 px nel corpo delle card.

### P2-6 · Ritmo e larghezze incoerenti
"Perché Flectos" è `max-w-5xl`, "Come funziona" è `max-w-2xl`: due contenitori diversi nella stessa pagina, con il secondo che sembra appartenere a un altro sito. In più i separatori `border-t` fanno leggere la pagina come un documento, non come una landing. Fix: un'unica larghezza, `py-20/24`, e alternare lo sfondo di una sezione invece di tracciare righe.

### P2-7 · Dark mode: la CTA cambia natura
In chiaro: viola → bianco su viola. In scuro: `purple-500 → purple-400` con **testo nero** (7,95:1, leggibile). Il contrasto regge, ma il peso visivo del bottone cambia completamente tra i due temi. Da uniformare (es. in dark: gradiente scuro + testo bianco) se si vuole un'identità stabile.

### P2-8 · Micro-copy
- *"Nessun account, nessun numero di telefono, nessuna raccolta dati"* — tripla negazione di fila + contraddizione con "Accedi" e con lo "schermo di login".
- *"Parla libero, resta invisibile"* — "invisibile" **a chi?** Il beneficio è vs aziende/relay, ma un lettore distratto può leggerlo come "invisibile ai tuoi contatti", che è l'opposto del desiderio.
- *"Flectos cifra le tue conversazioni end-to-end e le distribuisce su una rete di relay aperti"* — 3 righe e due concetti tecnici prima del primo beneficio.

### P2-9 · Dettagli minori
- Scrollbar personalizzata solo in dark (`dark ::-webkit-scrollbar`): incoerenza tra i temi.
- Il mock 1:1 non mostra gruppi, chiamate, file: proprio ciò che manca alla pagina (P1-2).
- `sitemap.xml` con `lastmod` 2026-06-22.
- `og-cover.png` (1200×630, 84 KiB): usa un **lucchetto generico** invece del logo Flectos (anelli orbitali), ha metà immagine vuota e come unico testo "Messaggistica privata cifrata su Nostr". È la prima cosa che si vede quando qualcuno condivide il link. Da rifare con logo, titolo "Parla libero, resta invisibile" e 3 bullet.

---

## 5. Performance — impatto diretto sul rimbalzo mobile

Misure reali sul build di produzione, visitatore anonimo su `/`, rete 1,6 Mbps + CPU 4×:

### P2-10 · I font sono il 64% del peso
4 pesi di Inter, **113-119 KiB ciascuno**, 337 KiB *scompattati* per peso → è il carattere **completo multi-script** (latino + estensione + cirillico + greco), di cui una UI italiana usa una frazione. Totale **463 KiB su 718 KiB**.

| Intervento | Peso font stimato |
|---|---|
| oggi | 463 KiB |
| subset latino/latin-ext, 4 pesi | ~110-130 KiB |
| subset latino, 2 pesi (400/700) | ~55-65 KiB |
| Inter variable subset latino | ~50 KiB (un solo file) |

Il `font-display: swap` c'è, ma con 463 KiB il testo cambia font durante il primo secondo: sembra un glitch. È il singolo intervento con il miglior rapporto impatto/sforzo di tutto l'audit.

### P2-11 · Il visitatore scarica 3 chunk che la landing non usa
Dalla richiesta reale del visitatore anonimo: `vendor-markdown` **48 KiB gz**, `vendor-nostr` **45 KiB gz**, `vendor-db` **31 KiB gz**, `authStore` **16 KiB gz**. Sono nel `modulepreload` dell'HTML perché il chunk d'ingresso li importa staticamente. Causa: `App.tsx` importa **eager** `useAuthStore`, `GroupJoinPage` e `Nip05Page`, più il raggruppamento `manualChunks` di `vite.config.ts`.

Un visitatore che vuole leggere quattro paragrafi scarica react-markdown, Dexie (IndexedDB) e la libreria Nostr.

Fix: `lazy()` su `GroupJoinPage` e `Nip05Page`; spostare il controllo di autenticazione dentro un componente lazy; verificare che `vendor-markdown` esca dal grafo statico dell'entry. Obiettivo: **< 150 KiB** totali sul primo paint.

### P2-12 · Il service worker precacha 2,0 MB al primo accesso
`registerSW` gira incondizionatamente in `main.tsx` (riga 25), anche sulla landing, e il manifest precacha 45 file per **2033 KiB** — incluso `ChatLayout` (336 KiB) e `DrivePage`, che il visitatore anonimo non userà mai. Sommato al critical path, il primo accesso costa **~2,7 MB**.

Trade-off onesto: il precache rende istantanee le visite successive (e serve per l'uso offline, che è una feature). Ma applicarlo a chi sta solo *valutando* l'app è sbagliato. Fix: registrare il SW dopo il login (o dopo la prima interazione) oppure precache ridotto per la superficie pubblica.

### P2-13 · Altri
- `theme-init.js` è una richiesta bloccante prima del paint (902 B): non inline-abile per via della CSP `script-src 'self'`, ma anticipabile con `<link rel="preload" as="script">`.
- Il mock è DOM, non immagine: ottimo, nessun costo di download.
- CSS 68 KiB (12 gz): accettabile.

---

## 6. Proposta di struttura per la nuova homepage

Obiettivo dichiarato: far capire in 5 secondi *cosa ottiene l'utente*, dargli una ragione per crederci, e portarlo a "Crea la tua identità" senza gergo.

| # | Sezione | Obiettivo | Contenuto proposto |
|---|---|---|---|
| 0 | Header | Orientare, non vendere | Logo · "Come funziona" · "Sicurezza" · **[Hai una chiave? Entra]** (ghost) · **[Crea identità]** (primario). *Sostieni spostato nel footer.* |
| 1 | Hero | Cos'è e perché | Badge beneficio ("Le tue conversazioni, solo tue") · H1 "Parla libero. Resta privato." · sottotitolo 2 righe **senza gergo** · CTA primaria + "Come funziona" · micro-riga di rassicurazione (*"Niente email, niente numero. Ci vogliono 30 secondi."*) · visual prodotto. **Mobile: testo prima, visual dopo.** |
| 2 | Capacità | Non è solo messaggi | 3 card: Chat e gruppi cifrati · Chiamate voce e video · File e backup tra dispositivi. Screenshot **reali**. |
| 3 | Garanzie | Perché fidarsi | 3 card: nessun numero né email · i relay non leggono · nessun tracker, nessun cookie, codice MIT. Link a `/security` e al repository. |
| 4 | Come funziona | Ridurre l'ansia tecnica | I 3 passi attuali (sono buoni) + link "Cosa sono npub e nsec?" e "Cosa vedono davvero i relay". Il gergo **qui**, non nell'hero. |
| 5 | Confronto | Differenziare | Tabella 4 righe × 5 colonne (WhatsApp/Telegram/Signal/Flectos). |
| 6 | Prezzi | *(dipende da una scelta non ancora fatta: se e come parlare del modello economico)* | Opzione minima: nessun riferimento al pagamento. Opzione massima: gratis + comodità opzionali + interoperabilità. Vedi `AUDIT` §8 domanda B. |
| 7 | FAQ | Abbattere le obiezioni | 6 voci (perdita chiave, costo, chi non usa Flectos, verifica della privacy, iOS, legalità) + `FAQPage` schema. |
| 8 | CTA finale | Chiudere | Stessa etichetta dell'hero: **"Crea la tua identità"**. |
| 9 | Footer | Fiducia e contatti | Privacy · Termini · Sicurezza · Codice · `@flectos.com` · stato del servizio · Sostieni. |

**Copy proposto per l'hero (variante "beneficio", pubblico ampio):**

> **Parla libero. Resta privato.**
> Messaggi, gruppi e chiamate cifrati sul tuo dispositivo. Nessun numero di telefono, nessuna email, nessun tracciamento. La tua identità è una chiave che tieni tu.
> **[Crea la tua identità]** [Come funziona]
> *Gratis. Niente pubblicità. Niente da installare: funziona nel browser.*

**Variante "nicchia" (se il target resta crypto/Nostr-native):** tenere "su Nostr" nel badge e aggiungere sopra la piega la prova che quel pubblico cerca (chiavi tue, NIP-17/44/59, relay indipendenti, codice MIT). Sono due pagine diverse: scegliere, o servire entrambe con un toggle di posizionamento — vedi domanda A.

---

## 7. Quick wins, in ordine di rapporto impatto/sforzo

| # | Intervento | Sforzo | Guadagno |
|---|---|---|---|
| 1 | `<title>` e `og:title` descrittivi | 10 min | ogni condivisione e ogni risultato Google |
| 2 | Disattivare/rimuovere i 2 link 404 | 15 min | elimina il danno peggiore |
| 3 | Fix collisione header a 320 px | 15 min | la pagina non sembra rotta |
| 4 | "Sostieni" fuori dall'header mobile | 10 min | meno rumore prima del valore |
| 5 | Riscrivere il sottotitolo senza gergo + "invisibile" → "privato" | 30 min | comprensione in 5 secondi |
| 6 | Subset dei font | 1-2 h | **-350 KiB** sul primo caricamento |
| 7 | Vero pulsante secondario (bordo ≥3:1) + gradiente CTA AA | 1 h | accessibilità + leggibilità |
| 8 | Tap target 44 px (header, footer) | 1 h | usabilità mobile |
| 9 | `lazy()` su GroupJoinPage/Nip05Page | 1-2 h | **-60/-90 KiB** |
| 10 | Spiegare gratis/pagato + `/pricing` | mezza giornata | fiducia e conversione |
| 11 | 3 card di capacità + screenshot reali | 1 giorno | il prodotto sembra 5× più grande |
| 12 | FAQ + `FAQPage` schema | 1 giorno | obiezioni + SEO |
| 13 | Prerender della landing | 1-2 giorni | indicizzazione reale |
| 14 | Nuovo `og-cover.png` | mezza giornata | anteprime link decenti |
| 15 | Hero mobile riordinata (testo prima) | mezza giornata | la metrica di conversione mobile |

---

## 8. Domande

Le prime cinque sono **decisive**: cambiano le raccomandazioni, non solo i dettagli. Le altre sono di contorno.

**A. Chi è il pubblico primario?** ~~(a) nativo-crypto/Nostr · (b) mainstream attento alla privacy · (c) entrambi~~ **Deciso il 15/09: (c)** — hero sul beneficio, sezione tecnica sotto. La pagina deve parlare a entrambi senza gergo sopra la piega.

**B. ~~Cosa è gratis per sempre e cosa si paga?~~ Risposta ricevuta il 15/09:** messaggi e chiamate gratis; i servizi dell'operatore (Blossom, inbox, push, nome `@flectos.com`) sono a pagamento ma **interoperabili** — l'utente può usare un altro server Blossom, anche proprio, senza vendor lock-in. **Resta una scelta di copy, non una raccomandazione.** Le opzioni sono tre: non parlarne affatto, dire "gratis" e basta, oppure dire "gratis" più il livello opzionale descritto **in termini di servizio** («chiamate senza limiti», «modalità che nasconde il tuo indirizzo di rete») e mai di infrastruttura. **Non ho deciso io quale.**

**C. ~~Repo pubblici e APK Android: quando?~~** **Deciso il 15/09:** stato "in arrivo" con raccolta di interesse (niente 404, niente dipendenza dalla pubblicazione dei repo).

**D. iOS: c'è una data indicativa?** "Presto" senza date è percepito come "mai". Meglio una finestra ("primi mesi del 2027") o togliere il riferimento?

**E. ~~La pagina resta solo in italiano?~~** *Risposta ricevuta il 15/09: italiano + inglese. Non ho deciso io come.* Le opzioni sono: solo landing in EN, oppure landing + accesso + onboarding. Nota di fatto, senza raccomandazione: un visitatore EN che entra in un'app ancora in italiano incontra una discontinuità di lingua.

**F. Qual è l'obiettivo misurabile di questa pagina** (identità create? installazioni PWA? donazioni?) e **accetti una misurazione privacy-friendly senza cookie** (es. Cloudflare Web Analytics, già nella CSP come `connect-src 'self'`... da valutare)? Senza un numero non sapremo mai se questi cambiamenti funzionano. In alternativa: solo misurazioni aggregate lato server su `/login`.

**G. ~~Quanto posso toccare il codice?~~** *Risposta ricevuta il 15/09: nessuna modifica al codice.* L'audit non contiene proposte implementative e non ne conterrà finché non sarà richiesto.

**H. Esistono screenshot reali dell'app** (chat, gruppi, chiamata, Drive) o dobbiamo produrli con dati finti come per il mock attuale?

**I. L'audit di sicurezza** (`security-audit-2026-09-07.md`) è divulgabile pubblicamente come prova? Oggi `/security` contiene solo la policy di divulgazione, che per un visitatore non è una prova di nulla.

**J. Tono di voce:** il "tu" informale e i titoli brevi funzionano; confermi? E il claim "Nessun tracker" possiamo renderlo verificabile in pagina ("zero richieste a domini terzi: Aprilo e guarda la scheda Rete")?

**K. La CSP stretta (nessuna risorsa di terze parti) resta un vincolo non negoziabile?** Lo spero: è un vantaggio competitivo. Ma esclude analytics, chat di supporto, embed video, mappe: va confermato prima di proporre soluzioni che li richiedono.

---

## 9. Limiti di questo audit

- Non ho accesso ai dati di campo (CrUX / Cloudflare) né al traffico reale: i numeri di performance sono misure sintetiche su rete simulata.
- Non ho accesso a keyword research né ai dati di conversione attuali.
- Il funnel è stato valutato fino alla schermata di accesso, non oltre (creazione identità, salvataggio chiave, primo messaggio): **quella parte merita un audit separato**, perché è lì che si perde la maggior parte di chi arriva motivato.
- Le schermate sono state prodotte sul build locale (`vite build` + `vite preview`) su `127.0.0.1:5199/5200`, non sulla produzione.

---

### Allegati — schermate

Le immagini stanno in **`docs/landing/schermate/`**, che è **esclusa da git** (`docs/landing/.gitignore`): pesa ~18 MB e si rigenera, quindi non va versionata.

```bash
node docs/landing/scherma.mjs                       # i mockup: confronto-*.png, variante-*-*.png, e-*.png
npx vite --port 5177 &                              # per la landing vera serve il dev server
node docs/landing/verifica-sito.mjs http://127.0.0.1:5177/
```

| File | Cosa mostra |
|---|---|
| `confronto-{oggi,a,b,c,d}.png` | le varianti di forma, desktop e telefono affiancati |
| `variante-{oggi,a,b,c,d,e}-{desktop,mobile}[-piena].png` | ogni variante a sé: viewport e pagina intera |
| `e-{funzioni,sotto-il-cofano,dove-passano,roadmap,faq,come-iniziare,sostegno,footer}[-telefono].png` | le sezioni della pagina completa |
| `sito-{desktop,telefono}-{chiaro,scuro}.png`, `sito-telefono-piccolo.png` | **la landing applicata al sito**, misurata dal vivo in cinque viste |

> **Le schermate citate in questo audit** (le cinque viste 1440×900, 390×844 e 320×568 in tema chiaro e scuro) sono state prodotte sul commit `e82eca0`, cioè **prima della riscrittura della landing**, e non sono più conservate: la cartella che le conteneva stava fuori dal repository. Per rifare quelle misure sullo stato attuale usa lo script qui sopra; per rifarle sullo stato di allora, `git checkout e82eca0` e poi lo stesso comando.
