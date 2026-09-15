/* Genera i quattro file di variante + la pagina di confronto.
   Uso: node genera.mjs
   Un solo posto da modificare (il markup qui sotto): i 4 HTML si rigenerano. */

import fs from 'node:fs'

const ICON = {
  shield: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>',
  moon: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1111.21 3a7 7 0 009.79 9.79z"/></svg>',
  bolt: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2L3 14h7l-1 8 10-12h-7l1-8z"/></svg>',
  lock: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 018 0v3"/></svg>',
  lockXs: '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 018 0v3"/></svg>',
  network: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="5" r="2.5"/><circle cx="5" cy="19" r="2.5"/><circle cx="19" cy="19" r="2.5"/><path d="M12 7.5v4M12 11.5l-5.5 5.5M12 11.5l5.5 5.5"/></svg>',
  eyeOff: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 3l18 18"/><path d="M10.6 5.2A9.9 9.9 0 0112 5c5 0 9 4.5 9 7 0 .9-.5 2-1.4 3.1"/><path d="M6.3 7.4C3.9 8.9 3 11 3 12c0 2.5 4 7 9 7 1.6 0 3-.4 4.3-1"/></svg>',
  key: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="8" cy="15" r="3.5"/><path d="M10.5 12.5L20 3M16 7l3 3M13.5 9.5l3 3"/></svg>',
  devices: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><rect x="3" y="5" width="13" height="10" rx="1.5"/><rect x="16.5" y="9" width="5" height="10" rx="1.5"/></svg>',
  id: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="11" r="2"/><path d="M5.5 16.5c.8-1.4 2-2 3.5-2s2.7.6 3.5 2M16 10h3M16 13h3"/></svg>',
  chat: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a8 8 0 01-8 8H7l-4 3v-6.5A8 8 0 0111 4h2a8 8 0 018 8z"/></svg>',
  phone: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 4h3l2 5-2.5 1.5a12 12 0 006 6L15 14l5 2v3a2 2 0 01-2.2 2A16 16 0 013 6.2A2 2 0 015 4z"/></svg>',
  download: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12M7 11l5 5 5-5M4 20h16"/></svg>',
}

const ORBIT = `<svg viewBox="0 0 600 400" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
  <ellipse cx="440" cy="120" rx="230" ry="120" transform="rotate(28 440 120)" stroke="#A855F7" stroke-width="1" fill="none"/>
  <ellipse cx="440" cy="120" rx="230" ry="120" transform="rotate(-30 440 120)" stroke="#A855F7" stroke-width="1" fill="none" opacity="0.5"/>
  <circle cx="440" cy="120" r="3" fill="#A855F7"/>
  <circle cx="260" cy="60" r="2.5" fill="#A855F7" opacity="0.6"/>
  <circle cx="570" cy="180" r="2.5" fill="#A855F7"/>
</svg>`

const FEATURES = [
  ['lock', 'Cifratura end-to-end', 'Ogni messaggio è cifrato con NIP-17/NIP-44: solo tu e il destinatario potete leggerlo. Nemmeno i relay vedono il contenuto o chi parla con chi.'],
  ['network', 'Nessun server centrale', 'I messaggi viaggiano su relay Nostr indipendenti e ridondanti. Niente azienda che può spegnerli, leggerli o venderti.'],
  ['eyeOff', 'Nessuna raccolta dati', 'Nessun account, nessuna email, nessun numero, nessun tracker. La tua identità è una coppia di chiavi che generi sul dispositivo.'],
  ['key', 'Le chiavi sono tue', 'Accedi con la tua chiave Nostr, un’estensione del browser, un signer remoto o la biometria (passkey). La chiave privata non lascia il tuo controllo.'],
  ['devices', 'Web, Android e presto iOS', 'Usa Flectos dal browser su telefono e desktop, installalo come app (PWA) o scarica l’app per Android. La versione per iOS è in arrivo.'],
  ['id', 'Identità portabile', 'La stessa identità Nostr funziona su qualsiasi altro client. Non sei prigioniero di Flectos: i tuoi contatti e messaggi ti seguono.'],
]

// La banda scura della variante B riusa i 3 passi già presenti in pagina
// (nessun testo inventato): la leva è il layout, non il contenuto.
const STEPS = [
  ['Crea la tua identità', 'Genera una coppia di chiavi in un istante, oppure accedi con una chiave Nostr che già possiedi.'],
  ['Trova chi vuoi contattare', 'Condividi il tuo identificativo pubblico (npub) o cerca quello di un contatto. Nessuna rubrica caricata.'],
  ['Scrivi al sicuro', 'I messaggi vengono cifrati sul tuo dispositivo prima di partire e decifrati solo dal destinatario.'],
]

/* ---------------------------------------------------------------------------
   Testi nel registro assertivo (solo variante D).
   Regola: sotto il titolo, ogni frase è un fatto, un numero o un'azione.
   Niente aggettivi. Dove un'affermazione non può essere assoluta, non si
   allarga: si toglie. Le frasi che promettevano più del verificabile sono
   state rimosse, non ammorbidite.
   --------------------------------------------------------------------------- */
const FEATURES_ASSERTIVO = [
  ['lock', 'Cifratura end-to-end', 'I messaggi vengono cifrati con NIP-17 su NIP-44. Li legge solo il destinatario: chi trasporta il messaggio vede testo cifrato.'],
  ['network', 'Relay indipendenti', 'I messaggi viaggiano su relay indipendenti, non su un server nostro. Nessuna azienda può spegnerli tutti.'],
  ['eyeOff', 'Nessun dato personale', 'Non chiediamo email, numero o nome. La chiave privata nasce sul tuo dispositivo e non ne esce.'],
  ['key', 'La chiave resta tua', 'Entri con una chiave Nostr, un’estensione del browser, un signer remoto o una passkey. La chiave privata resta sotto il tuo controllo.'],
  ['devices', 'Browser, Android, iOS in sviluppo', 'Funziona nel browser su telefono e desktop e si installa come app. C’è l’app per Android; quella per iOS è in sviluppo.'],
  ['id', 'Identità portabile', 'La stessa identità funziona su qualsiasi client Nostr. Contatti e conversazioni restano tuoi anche se domani usi un’altra app.'],
]

const STEPS_ASSERTIVO = [
  ['Crea la tua identità', 'Il dispositivo genera una coppia di chiavi. Non c’è niente da registrare, niente da confermare.'],
  ['Trova chi vuoi contattare', 'Scambiate il vostro indirizzo pubblico. Nessuna rubrica da caricare, nessun invito via SMS.'],
  ['Scrivi al sicuro', 'Il messaggio viene cifrato prima di uscire dal dispositivo. Lo decifra solo il destinatario.'],
]

const LOGO = '../../src/assets/logo.svg'

const ORBIT_MARK = `<svg class="orbit-mark" viewBox="0 0 32 32" aria-hidden="true">
  <ellipse cx="16" cy="16" rx="12" ry="6" transform="rotate(28 16 16)" stroke="currentColor" stroke-width="1.6" fill="none"/>
  <ellipse cx="16" cy="16" rx="12" ry="6" transform="rotate(-32 16 16)" stroke="currentColor" stroke-width="1.6" fill="none" opacity="0.55"/>
  <circle cx="16" cy="16" r="2.4" fill="currentColor"/>
</svg>`

const REVEAL = `<script>
  // Ingresso leggero delle sezioni allo scroll. Rispetta prefers-reduced-motion
  // e ha una rete di sicurezza: se qualcosa non scatta, dopo 3s è tutto visibile.
  (function () {
    var items = document.querySelectorAll('.reveal')
    function showAll() { items.forEach(function (el) { el.classList.add('in') }) }
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || !('IntersectionObserver' in window)) { showAll(); return }
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target) } })
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.05 })
    items.forEach(function (el) { io.observe(el) })
    setTimeout(showAll, 3000)
  })()
</script>`

const page = ({ cls, label, title, levers, h1, primary, sub = SUB_OGGI, micro = '', headerCta = 'Accedi', features = FEATURES, steps = STEPS }) => `<!DOCTYPE html>
<html lang="it">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} — mockup landing Flectos</title>
<link rel="stylesheet" href="varianti.css">
</head>
<body class="${cls}">

<div class="variant-bar"><strong>${label}</strong> ${title}<span class="levers">${levers}</span></div>

<header class="site-head">
  <nav class="wrap">
    <a class="brand" href="#"><img src="${LOGO}" alt=""><span>FLECTOS</span></a>
    <div class="head-actions">
      <button class="icon-btn" aria-label="Passa alla modalità scura">${ICON.moon}</button>
      <button class="btn-ghost sm donate">${ICON.bolt} Sostieni</button>
      <a class="btn-primary sm" href="#">${headerCta}</a>
    </div>
  </nav>
</header>

<section class="hero">
  <div class="orbit">${ORBIT}</div>
  <div class="wrap hero-grid">
    <div class="hero-copy">
      <span class="badge">${ICON.shield} Messaggistica cifrata su Nostr</span>
      <h1 class="hero-h1">${h1}</h1>
      <p class="sub">${sub}</p>
      <div class="cta-row">
        <a class="btn-primary" href="#">${primary}</a>
        <a class="btn-ghost" href="#come-funziona">Come funziona</a>
      </div>
      ${micro ? `<p class="micro">${micro}</p>` : ''}
    </div>
    <div class="phone">
      <div class="phone-screen">
        <div class="phone-head">
          <div class="avatar"></div><span class="name">Anna</span>
          <span class="e2e">${ICON.lockXs} E2E</span>
        </div>
        <div class="phone-body">
          <div class="bubble other">Ci vediamo alle 18?</div>
          <div class="bubble own">Perfetto, porto io il caffè</div>
          <div class="bubble other">Top. Nessuno può leggerci qui</div>
          <div class="composer"><div class="composer-bar"></div><div class="composer-send"></div></div>
        </div>
      </div>
    </div>
  </div>
</section>

<section class="features reveal">
  <div class="wrap">
    <h2 class="sec-title">${ORBIT_MARK}<span>Perché Flectos</span></h2>
    <div class="feature-grid">
      ${features.map(([i, t, p]) => `<article class="feature"><div class="feature-icon">${ICON[i]}</div><h3>${t}</h3><p>${p}</p></article>`).join('\n      ')}
    </div>
  </div>
</section>

<section class="band" id="come-funziona">
  <div class="band-orbit">${ORBIT}</div>
  <div class="wrap band-grid">
    ${steps.map(([t, p], n) => `<div class="band-item reveal"><span class="num">${n + 1}</span><h3>${t}</h3><p>${p}</p></div>`).join('\n    ')}
  </div>
</section>

${REVEAL}

</body>
</html>
`

const H1_OGGI = 'Parla libero, <span class="grad">resta invisibile</span>'
const H1_SOLIDO = 'Parla libero, <em>resta invisibile</em>'
const H1_ASSERTIVO = 'Parla libero.<br><em>Resta privato.</em>'
const SUB_OGGI = 'Flectos cifra le tue conversazioni end-to-end e le distribuisce su una rete di relay aperti. Nessun account, nessun numero di telefono, nessuna raccolta dati. La chiave resta tua.'
const SUB_ASSERTIVO = 'I messaggi vengono cifrati sul tuo dispositivo, prima di uscire. Non servono numero di telefono né email: l’identità è una coppia di chiavi che resta da te. Non usiamo cookie e non raccogliamo statistiche.'

const VARIANTS = [
  {
    file: 'variante-oggi.html', cls: 'v-oggi', label: 'OGGI',
    title: 'La pagina attuale, riprodotta fedelmente',
    levers: 'nessuna leva applicata',
    h1: H1_OGGI, primary: 'Inizia ora',
  },
  {
    file: 'variante-a.html', cls: 'v-a', label: 'VARIANTE A',
    title: 'Gerarchia e contenimento',
    levers: 'leve 1 · 2 · 3 · 5 · 10',
    h1: H1_OGGI.replace('<span class="grad">', '<span>'), primary: 'Inizia ora',
  },
  {
    file: 'variante-b.html', cls: 'v-b', label: 'VARIANTE B',
    title: 'Spina dorsale e respiro',
    levers: 'A + leve 7 · 8',
    h1: H1_OGGI.replace('<span class="grad">', '<span>'), primary: 'Inizia ora',
  },
  {
    file: 'variante-c.html', cls: 'v-c', label: 'VARIANTE C',
    title: 'Tipografia e densità',
    levers: 'A + leve 10 · 12',
    h1: H1_SOLIDO, primary: 'Inizia ora',
  },
  {
    file: 'variante-d.html', cls: 'v-d', label: 'VARIANTE D',
    title: 'La proposta: forma di C + banda di B + anelli, chiaro netto, movimento — e i testi nel registro assertivo',
    levers: 'C + B + leve 6 · 9 · 11 · testi riscritti',
    h1: H1_ASSERTIVO, primary: 'Inizia gratis', headerCta: 'Inizia gratis',
    sub: SUB_ASSERTIVO,
    micro: 'Nessuna richiesta a domini esterni: apri la scheda Rete e controlla.',
    features: FEATURES_ASSERTIVO, steps: STEPS_ASSERTIVO,
  },
  {
    file: 'variante-e.html', cls: 'v-d v-e', label: 'VARIANTE E',
    title: 'La pagina completa: tutte le sezioni scelte',
    levers: 'D + Funzioni · Sotto il cofano · Dove passano i messaggi · Roadmap · FAQ · Sostegno',
    h1: H1_ASSERTIVO, primary: 'Inizia gratis', headerCta: 'Inizia gratis',
    sub: SUB_ASSERTIVO,
    micro: 'Nessuna richiesta a domini esterni: apri la scheda Rete e controlla.',
    features: FEATURES_ASSERTIVO, steps: STEPS_ASSERTIVO,
    full: true, compare: false,
  },
]

/* ---------------------------------------------------------------------------
   VARIANTE E — la pagina completa: la D più le sette sezioni scelte.
   Corpo con classe "v-d v-e": eredita tutto il linguaggio della D e aggiunge
   le sezioni. Esclusa dal confronto a righe (è un'altra cosa: non una variante
   di forma, ma la pagina intera).
   --------------------------------------------------------------------------- */

const CAPS = [
  ['chat', 'Chat e gruppi', 'Conversazioni uno a uno cifrate con NIP-17. Nei gruppi la chiave viaggia dentro un messaggio cifrato: chi trasporta i messaggi vede testo chiuso.'],
  // Descrizione vincolata: le chiamate si raccontano solo così. Niente STUN,
  // TURN, relay, ICE, NAT, indirizzi IP né percentuali di riuscita.
  ['phone', 'Chiamate vocali e video', 'Tramite WebRTC, cifrate da un capo all’altro.'],
  ['download', 'File e backup', 'I file escono dal dispositivo già cifrati e finiscono in uno spazio che scegli tu. Il backup delle conversazioni vive lì, non su un server nostro.'],
]

const RELAYS = ['wss://nos.lol', 'wss://relay.primal.net', 'wss://relay.damus.io', 'wss://relay.0xchat.com']

const FAQ = [
  ['Se perdo la chiave, perdo tutto?', 'Sì. La chiave privata è l’unico modo per aprire l’identità: non esiste un pulsante di recupero, perché non esiste un server che ti conosce. Per questo l’app ti chiede di salvarla prima di entrare, e puoi usare una passkey per non doverla digitare ogni volta.'],
  ['Quanto costa?', 'I messaggi non si pagano e non c’è pubblicità.'],
  ['Posso scrivere a chi usa WhatsApp?', 'No. Servono due persone su Flectos, o su un altro client Nostr. È il limite più grande oggi, e preferiamo dirlo qui che fartelo scoprire dopo.'],
  ['Chi può leggere i miei messaggi?', 'Solo tu e il destinatario. Chi trasporta i messaggi vede testo cifrato; vede però il destinatario e l’orario, a meno che tu non usi l’inbox personale.'],
  ['Come faccio a fidarmi di quello che dite?', 'Non fidarti: controlla. Flectos non carica niente da domini esterni — apri la scheda Rete del browser e verifica. I messaggi vengono cifrati sul tuo dispositivo, e con il codice pubblico potrai leggere come.'],
  ['Serve installare qualcosa?', 'No. Funziona nel browser, su telefono e su computer, e si può installare come app.'],
]

const pageFull = ({ cls, label, title, levers, h1, primary, headerCta, sub, micro, features, steps }) => `<!DOCTYPE html>
<html lang="it">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} — mockup landing Flectos</title>
<link rel="stylesheet" href="varianti.css">
</head>
<body class="${cls}">

<div class="variant-bar"><strong>${label}</strong> ${title}<span class="levers">${levers}</span></div>

<header class="site-head">
  <nav class="wrap">
    <a class="brand" href="#"><img src="${LOGO}" alt=""><span>FLECTOS</span></a>
    <div class="head-actions">
      <button class="icon-btn" aria-label="Passa alla modalità scura">${ICON.moon}</button>
      <button class="btn-ghost sm donate">${ICON.bolt} Sostieni</button>
      <a class="btn-primary sm" href="#">${headerCta}</a>
    </div>
  </nav>
</header>

<section class="hero">
  <div class="orbit">${ORBIT}</div>
  <div class="wrap hero-grid">
    <div class="hero-copy">
      <span class="badge">${ICON.shield} Messaggistica cifrata su Nostr</span>
      <h1 class="hero-h1">${h1}</h1>
      <p class="sub">${sub}</p>
      <div class="cta-row">
        <a class="btn-primary" href="#">${primary}</a>
        <a class="btn-ghost" href="#come-iniziare">Come funziona</a>
      </div>
      <p class="micro">${micro}</p>
    </div>
    <div class="phone">
      <div class="phone-screen">
        <div class="phone-head">
          <div class="avatar"></div><span class="name">Anna</span>
          <span class="e2e">${ICON.lockXs} E2E</span>
        </div>
        <div class="phone-body">
          <div class="bubble other">Ci vediamo alle 18?</div>
          <div class="bubble own">Perfetto, porto io il caffè</div>
          <div class="bubble other">Top. Nessuno può leggerci qui</div>
          <div class="composer"><div class="composer-bar"></div><div class="composer-send"></div></div>
        </div>
      </div>
    </div>
  </div>
</section>

<section class="section reveal" id="funzioni">
  <div class="wrap">
    <div class="sec-head">${ORBIT_MARK}<h2>Funzioni</h2></div>
    <div class="caps">
      ${CAPS.map(([i, t, p]) => `<div class="cap">${ICON[i]}<h3>${t}</h3><p>${p}</p></div>`).join('\n      ')}
    </div>
  </div>
</section>

<section class="features reveal">
  <div class="wrap">
    <h2 class="sec-title">${ORBIT_MARK}<span>Perché Flectos</span></h2>
    <div class="feature-grid">
      ${features.map(([i, t, p]) => `<article class="feature"><div class="feature-icon">${ICON[i]}</div><h3>${t}</h3><p>${p}</p></article>`).join('\n      ')}
    </div>
  </div>
</section>

<section class="section reveal" id="sotto-il-cofano">
  <div class="wrap">
    <div class="sec-head">${ORBIT_MARK}<h2>Sotto il cofano</h2><p>Per chi vuole i dettagli prima di fidarsi.</p></div>
    <dl class="tech">
      <div><dt>Protocollo</dt><dd>Nostr. Non esiste un server centrale: i messaggi passano da relay indipendenti e la stessa identità funziona su altri client.</dd></div>
      <div><dt>Cifratura</dt><dd><code>NIP-17</code> per i messaggi diretti, <code>NIP-44</code> per il contenuto, <code>NIP-59</code> per nascondere il mittente dietro una chiave usata una volta sola.</dd></div>
      <div><dt>Cosa vedono i relay</dt><dd>Il contenuto no. Il destinatario sì, insieme a data e dimensione. L’inbox personale toglie anche quello.</dd></div>
      <div><dt>Interoperabilità</dt><dd>Chiavi standard, file su server compatibili Blossom, nomi <code>NIP-05</code>. Puoi puntare Flectos a un server tuo.</dd></div>
      <div><dt>Codice</dt><dd>Licenza MIT. Repository pubblico in arrivo.</dd></div>
    </dl>
  </div>
</section>

<section class="section reveal" id="dove-passano">
  <div class="wrap">
    <div class="sec-head">${ORBIT_MARK}<h2>Dove passano i tuoi messaggi</h2><p>Questi sono i relay a cui Flectos si collega all’avvio. Puoi cambiarli o aggiungere i tuoi.</p></div>
    <div class="table">
      ${RELAYS.map(r => `<div class="row"><code>${r}</code><span class="tag">pubblico · indipendente</span></div>`).join('\n      ')}
    </div>
    <p class="after"><strong>Cosa gestisce l’operatore.</strong> Solo servizi opzionali: l’inbox personale (<code>inbox.flectos.com</code>), lo spazio per i file, le notifiche push e i nomi <code>@flectos.com</code>. Se non li usi, l’operatore non vede nulla: nel codice del backend non esiste nessuna funzione che decifra.</p>
  </div>
</section>

<section class="section reveal" id="roadmap">
  <div class="wrap">
    <div class="sec-head">${ORBIT_MARK}<h2>A che punto siamo</h2><p>Nessuna data promessa: quando una cosa è pronta, la trovi qui.</p></div>
    <div class="table">
      <div class="row"><b>Web (installabile come app)</b><span class="tag ok">disponibile</span></div>
      <div class="row"><b>Android</b><span class="tag ok">disponibile</span></div>
      <div class="row"><b>iOS</b><span class="tag">non ancora iniziato</span></div>
    </div>
  </div>
</section>

<section class="section reveal" id="faq">
  <div class="wrap">
    <div class="sec-head">${ORBIT_MARK}<h2>Domande scomode</h2></div>
    <div class="faq">
      ${FAQ.map(([q, a]) => `<details><summary>${q}</summary><p>${a}</p></details>`).join('\n      ')}
    </div>
  </div>
</section>

<section class="section reveal" id="come-iniziare">
  <div class="wrap">
    <div class="band-grid">
      ${steps.map(([t, p], n) => `<div class="band-item"><span class="num">${n + 1}</span><h3>${t}</h3><p>${p}</p></div>`).join('\n      ')}
    </div>
  </div>
</section>

<section class="section reveal" id="sostegno">
  <div class="wrap">
    <div class="support">
      <h2>Sostieni Flectos</h2>
      <p>Niente pubblicità, niente vendita di dati, niente abbonamento. Se Flectos ti è utile, puoi mandare qualche satoshi: il sostegno passa da Lightning.</p>
      <button class="btn-primary">${ICON.bolt} Sostieni Flectos</button>
    </div>
  </div>
</section>

<footer class="site-foot">
  <div class="wrap">
    <div class="brand"><img src="${LOGO}" alt=""><span>© 2026 Flectos · Messaggistica privata su Nostr</span></div>
    <nav>
      <a href="#">Privacy</a><a href="#">Termini</a><a href="#">Sicurezza</a>
      <a href="#">Sostieni</a><a href="#">Codice (in arrivo)</a>
    </nav>
  </div>
</footer>

${REVEAL}

</body>
</html>
`

for (const v of VARIANTS) {
  fs.writeFileSync(new URL(v.file, import.meta.url), v.full ? pageFull(v) : page(v))
  console.log('scritto', v.file)
}

// ---------- pagina di confronto: desktop e telefono, affiancati ----------
const frames = VARIANTS.filter(v => v.compare !== false).flatMap(v => `
  <div class="cmp-row">
    <div class="cmp-label"><strong>${v.label}</strong><span>${v.title}</span><em>${v.levers}</em></div>
    <div class="cmp-frames">
      <div class="frame desktop"><iframe src="${v.file}" width="1280" height="860" title="${v.label} desktop"></iframe></div>
      <div class="frame mobile"><iframe src="${v.file}" width="390" height="760" title="${v.label} mobile"></iframe></div>
    </div>
  </div>`).join('\n')

fs.writeFileSync(new URL('confronto.html', import.meta.url), `<!DOCTYPE html>
<html lang="it">
<head>
<meta charset="UTF-8">
<title>Confronto varianti — landing Flectos</title>
<link rel="stylesheet" href="varianti.css">
<style>
  body { background: #e9e5f2; padding: 24px 0 60px; }
  .cmp-head { max-width: 1400px; margin: 0 auto 28px; padding: 0 24px; }
  .cmp-head h1 { font-size: 22px; font-weight: 700; }
  .cmp-head p { color: #4B5563; font-size: 14px; margin-top: 6px; max-width: 70ch; }
  .cmp-row { max-width: 1400px; margin: 0 auto 40px; padding: 0 24px; }
  .cmp-label { display: flex; gap: 12px; align-items: baseline; flex-wrap: wrap; margin-bottom: 10px; }
  .cmp-label strong { font-size: 13px; letter-spacing: .08em; color: #6B21A8; }
  .cmp-label span { font-size: 15px; font-weight: 600; }
  .cmp-label em { font-style: normal; font-size: 12px; color: #6b6478; margin-left: auto; }
  .cmp-frames { display: flex; gap: 20px; align-items: flex-start; flex-wrap: wrap; }
  .frame { background: #fff; border-radius: 14px; overflow: hidden;
           box-shadow: 0 10px 30px -18px rgba(40,20,70,.45); border: 1px solid #d8d0e6; }
  .frame.desktop { width: 660px; height: 444px; }
  .frame.desktop iframe { width: 1280px; height: 860px; border: 0; transform: scale(.5156); transform-origin: top left; }
  .frame.mobile { width: 300px; height: 585px; }
  .frame.mobile iframe { width: 390px; height: 760px; border: 0; transform: scale(.7692); transform-origin: top left; }
</style>
</head>
<body>
  <div class="cmp-head">
    <h1>Landing Flectos — quattro varianti sull'identità visiva</h1>
    <p>Ogni variante è un file autonomo e apribile singolarmente (<code>variante-oggi.html</code>, <code>variante-a.html</code>, <code>variante-b.html</code>, <code>variante-c.html</code>).
       Le leve applicate sono elencate accanto a ciascuna. A sinistra il desktop (1280px), a destra il telefono (390px).</p>
  </div>
${frames}
</body>
</html>
`)
console.log('scritto confronto.html')
