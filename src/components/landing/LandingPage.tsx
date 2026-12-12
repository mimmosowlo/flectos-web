import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { ThemeToggle } from '../ui/ThemeToggle'
import { DonateButton } from '../donate/DonateButton'
import { Icon } from '../ui/Icon'
import { DEFAULT_RELAYS } from '../../store/relayStore'
import { useTranslation, type TranslationKey } from '../../i18n'
import { Trans } from '../../i18n/Trans'
import { LocaleSwitcher } from '../ui/LocaleSwitcher'
import { LocaleSuggestion } from '../ui/LocaleSuggestion'
import logoSvg from '../../assets/logo.svg'

// Landing pubblica servita su "/" per i visitatori non autenticati.
// Obiettivo: spiegare cos'è Flectos a chi arriva da una ricerca/social PRIMA
// di mostrargli lo schermo di login. Gli utenti autenticati non vedono mai
// questa pagina (App.tsx instrada "/" alla chat).
//
// ── Riscrittura (2026-09-15) ────────────────────────────────────────────────
// Nasce da un audit misurato (docs/landing/AUDIT-landing-ui-ux-2026-09-15.md) e
// da cinque varianti a confronto (docs/landing/). Le scelte applicate qui:
//
// 1. Gergo spostato sotto: il titolo dice il beneficio; "Nostr", "relay" e i
//    NIP vivono in "Sotto il cofano". Chi è del giro li trova, chi non lo è non
//    scappa alla prima riga.
// 2. Registro assertivo: sotto il titolo ogni frase è un fatto, un numero o
//    un'azione. Dove un'affermazione non era verificabile è stata TOLTA, non
//    ammorbidita ("nemmeno i relay vedono chi parla con chi" non c'è più: il
//    destinatario viaggia in chiaro nel tag `p` del gift wrap NIP-59).
// 3. Il viola torna a fare una cosa sola: l'azione. Prima era su CTA, icone,
//    badge, link e decorazioni insieme, quindi non segnalava più niente.
// 4. Superfici piatte con bordi visibili al posto delle ombre morbide, e bordo
//    dei pulsanti secondari a 3,3:1 (WCAG 1.4.11 chiede 3:1: quello di prima
//    stava a 1,24:1).
// 5. Una sezione a piena larghezza (la banda scura) dà ritmo alla pagina, porta
//    il tema scuro dentro quello chiaro e ospita il motivo degli anelli.
// 6. Gli anelli del logo diventano un segno ricorrente: due sole scale, piccolo
//    accanto ai titoli di sezione e grande una volta sola nella banda.
// 7. Movimento leggero: le sezioni entrano con una dissolvenza. Si spegne per
//    chi ha "riduci animazioni" attivo e ha una rete di sicurezza a 3s.
//
// Nessun asset/font/script di terze parti: tutto resta dentro la CSP
// (script-src 'self') e non tocca auth/crypto/rete.

// Il repository è ancora privato: un link qui darebbe 404. Fino a quando non è
// pubblico, la distribuzione è indicata come "in arrivo" in "A che punto
// siamo", un link morto su una pagina che chiede fiducia costa più di un
// pulsante mancante.
// const ANDROID_APK_URL = 'https://github.com/mimmosowlo/flectos-android/releases/latest'

// Pulsanti condivisi (pillole).
// Primario: gradiente chiuso su `primary`, con la coda chiara di prima il
// testo bianco scendeva a 3,96:1, sotto la soglia AA di 4,5:1.
const BTN_PRIMARY =
  'inline-flex items-center justify-center gap-2 rounded-full font-medium transition ' +
  'bg-gradient-to-br from-primary to-primary-light text-white ' +
  'shadow-[0_8px_20px_-10px_rgba(107,33,168,0.55)] hover:brightness-110 ' +
  'dark:from-purple-500 dark:to-purple-400 dark:text-amoled-bg dark:shadow-none'
// Secondario: bordo `landing.outline` (3,3:1 sul fondo) invece del bordo quasi
// invisibile di prima; in scuro `zinc-500`, 4,35:1 sul nero.
const BTN_GHOST =
  'inline-flex items-center justify-center gap-2 rounded-full font-medium transition ' +
  'border border-landing-outline bg-landing-panel text-landing-ink hover:bg-landing-alt ' +
  'dark:border-zinc-500 dark:bg-transparent dark:text-gray-200 dark:hover:bg-amoled-elevated'

type FeatureIcon = 'lock' | 'network' | 'eyeOff' | 'key' | 'devices' | 'id'
type CapIcon = 'chat' | 'phone' | 'download'

// ── Movimento leggero ───────────────────────────────────────────────────────
// Un solo comportamento, con tre paletti: si muove solo all'ingresso, chi ha
// "riduci animazioni" attivo vede tutto subito, e se l'observer non scatta per
// qualunque motivo un timeout mostra il contenuto comunque. Il testo non deve
// mai dipendere da un'animazione per essere visibile.
function Reveal({ id, children, className = '' }: { id?: string; children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const [shown, setShown] = useState(false)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const reduced =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduced || typeof IntersectionObserver === 'undefined') {
      setShown(true)
      return
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            setShown(true)
            io.unobserve(e.target)
          }
        }
      },
      { rootMargin: '0px 0px -8% 0px', threshold: 0.05 },
    )
    io.observe(el)
    const safety = window.setTimeout(() => setShown(true), 3000)
    return () => {
      io.disconnect()
      window.clearTimeout(safety)
    }
  }, [])

  return (
    <div
      id={id}
      ref={ref}
      className={`scroll-mt-20 transition-[opacity,transform] duration-500 ease-out ${
        shown ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-3'
      } ${className}`}
    >
      {children}
    </div>
  )
}

// Anelli orbitali del logo: il segno ricorrente. Piccolo accanto ai titoli di
// sezione, grande una volta sola nella banda scura. Puramente decorativo.
function OrbitMark({ className = 'w-6 h-6' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <ellipse cx="16" cy="16" rx="12" ry="6" transform="rotate(28 16 16)" stroke="currentColor" strokeWidth="1.6" />
      <ellipse cx="16" cy="16" rx="12" ry="6" transform="rotate(-32 16 16)" stroke="currentColor" strokeWidth="1.6" opacity="0.55" />
      <circle cx="16" cy="16" r="2.4" fill="currentColor" />
    </svg>
  )
}

// Sfondo dell'hero e della banda: stesse ellissi del logo, in grande.
function OrbitBackdrop({ className = 'opacity-[0.14] dark:opacity-50' }: { className?: string }) {
  return (
    <svg
      className={`pointer-events-none absolute inset-0 w-full h-full ${className}`}
      viewBox="0 0 600 400"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
    >
      <ellipse cx="440" cy="120" rx="230" ry="120" transform="rotate(28 440 120)" stroke="#A855F7" strokeWidth="1" fill="none" />
      <ellipse cx="440" cy="120" rx="230" ry="120" transform="rotate(-30 440 120)" stroke="#A855F7" strokeWidth="1" fill="none" opacity="0.5" />
      <circle cx="440" cy="120" r="3" fill="#A855F7" />
      <circle cx="260" cy="60" r="2.5" fill="#A855F7" opacity="0.6" />
      <circle cx="570" cy="180" r="2.5" fill="#A855F7" />
    </svg>
  )
}

// Intestazione di sezione: anelli + titolo (+ eventuale sottotitolo).
// `id` è obbligatorio perché ogni <section> si etichetta con aria-labelledby:
// senza, lo screen reader annuncia una sezione senza nome.
function SectionHead({ id, title, sub }: { id: string; title: string; sub?: string }) {
  return (
    <div className="text-center mb-8">
      <OrbitMark className="w-6 h-6 mx-auto mb-2.5 text-primary dark:text-purple-400" />
      <h2 id={id} className="text-2xl sm:text-[26px] font-bold tracking-tight text-landing-ink dark:text-gray-100">{title}</h2>
      {sub && <p className="mt-2.5 mx-auto max-w-[52ch] text-base text-landing-body dark:text-gray-400">{sub}</p>}
    </div>
  )
}

// Frammento tecnico in linea (nomi dei NIP, domini dei servizi): un solo stile,
// così non ci sono tre modi diversi di scrivere <code> nella stessa pagina.
function Code({ children }: { children: ReactNode }) {
  return (
    <code className="font-mono text-sm bg-landing-alt dark:bg-amoled-elevated px-1.5 py-0.5 rounded">
      {children}
    </code>
  )
}

// Barre della nota vocale: altezze FISSE, nessuna animazione.
//
// Il mock è un'illustrazione: un player finto che si muove sarebbe CPU spesa
// per far oscillare delle barre che non riproducono niente. Le prime cinque
// sono più chiare, come in un vocale già avviato: è ciò che lo fa leggere come
// "audio" invece che come decorazione.
const BARRE_VOCALE = [5, 8, 11, 7, 13, 9, 6, 12, 8, 10, 5, 7, 11, 6]
const BARRE_SUONATE = 5

function VoiceBubble() {
  return (
    <div className="max-w-[78%] flex items-center gap-2 px-2.5 py-1.5 rounded-2xl rounded-bl-sm bg-[#17131f]">
      <div
        className="shrink-0 flex items-center justify-center rounded-full bg-purple-500"
        style={{ width: 18, height: 18 }}
      >
        <Icon name="play" className="w-2.5 h-2.5 text-white" />
      </div>
      <div className="flex items-center gap-[2px]" style={{ height: 14 }}>
        {BARRE_VOCALE.map((altezza, i) => (
          <div
            key={i}
            className="w-[2px] rounded-full"
            style={{ height: altezza, background: i < BARRE_SUONATE ? '#c4b5fd' : '#544c63' }}
          />
        ))}
      </div>
      <span className="text-[10px] tabular-nums text-[#9a92ab]">0:14</span>
    </div>
  )
}

// Mock del prodotto mostrato nell'hero. Contenuti volutamente FINTI (nessun
// npub/contatto/messaggio reale): è un'illustrazione, non dati veri. Il testo
// passa comunque dal dizionario: si legge, e una conversazione in italiano su
// una pagina inglese si nota subito.
//
// La conversazione è cambiata due volte, e la ragione è nel primo commit di
// questo file: la versione precedente chiudeva con «Nessuno può leggerci qui»
// detto da Anna. Nessuno parla così — era una promessa pubblicitaria messa in
// bocca a una persona, e per giunta ripeteva l'hero due righe più in alto.
// Ora Anna non dice niente: risponde con un vocale. Il vantaggio lo mostra la
// scena (chi scrive riceve una voce, non un riassunto), il lucchetto e il badge
// E2E lo dicono, e nessuno deve vendere niente.
function PhoneMock() {
  const { t } = useTranslation()
  return (
    <div
      className="w-[230px] shrink-0 rounded-[34px] p-3 bg-[#0c0910] dark:bg-black dark:border dark:border-amoled-border
        shadow-[0_30px_60px_-28px_rgba(30,10,60,0.55)]"
      aria-hidden="true"
    >
      <div className="rounded-[24px] overflow-hidden bg-black">
        <div className="flex items-center gap-2 px-3.5 py-2.5 bg-[#0f0b17] text-white">
          <div className="rounded-full bg-gradient-to-br from-primary-light to-purple-500" style={{ width: 26, height: 26 }} />
          <span className="text-[13px] font-semibold">{t('landing.mock.contact')}</span>
          <span className="ml-auto text-[10px] text-emerald-300 flex items-center gap-1">
            <Icon name="lock" className="w-2.5 h-2.5" /> E2E
          </span>
        </div>
        <div className="p-3.5 bg-[#050505] flex flex-col gap-2 min-h-[230px]">
          {/* La domanda è di chi guarda la pagina (a destra). */}
          <div className="max-w-[78%] self-end px-2.5 py-1.5 rounded-2xl rounded-br-sm bg-primary-light text-white text-[12px] leading-snug">
            {t('landing.mock.question')}
          </div>
          {/* Anna risponde a voce (a sinistra), poi si fissa l'appuntamento. */}
          <VoiceBubble />
          <div className="max-w-[78%] self-end px-2.5 py-1.5 rounded-2xl rounded-br-sm bg-primary-light text-white text-[12px] leading-snug">
            {t('landing.mock.closing')}
          </div>
          <div className="mt-auto flex items-center gap-2 bg-[#111] rounded-full px-2.5 py-1.5">
            <div className="flex-1 h-2 rounded bg-[#2a2530]" />
            <div className="rounded-full bg-purple-500" style={{ width: 22, height: 22 }} />
          </div>
        </div>
      </div>
    </div>
  )
}

// ── Contenuti ───────────────────────────────────────────────────────────────
// I testi vivono nel dizionario, qui restano solo le CHIAVI. E le chiavi sono
// tipizzate (`TranslationKey`): un refuso è un errore di compilazione invece di
// una scritta vuota a schermo. Le icone restano, perché sono struttura.

/** Titolo e corpo di una voce: due chiavi, mai due stringhe. */
type Voce = { titolo: TranslationKey; corpo: TranslationKey }

const FUNZIONI: ({ icon: CapIcon } & Voce)[] = [
  {
    icon: 'chat',
    titolo: 'landing.features.chat.title',
    corpo: 'landing.features.chat.body',
  },
  {
    icon: 'phone',
    titolo: 'landing.features.calls.title',
    // Descrizione vincolata: le chiamate si raccontano solo così, senza STUN,
    // TURN, relay, ICE, NAT, indirizzi IP né percentuali di riuscita. Sono
    // dettagli che non aiutano a decidere e che invecchiano al primo cambio di
    // configurazione. Il livello a pagamento, se mai si spiegherà, va detto in
    // termini di servizio ("chiamate senza limiti", "modalità che nasconde il
    // tuo indirizzo di rete"), mai di infrastruttura.
    corpo: 'landing.features.calls.body',
  },
  {
    icon: 'download',
    titolo: 'landing.features.files.title',
    corpo: 'landing.features.files.body',
  },
]

const GARANZIE: ({ icon: FeatureIcon } & Voce)[] = [
  {
    icon: 'lock',
    titolo: 'landing.guarantees.e2e.title',
    corpo: 'landing.guarantees.e2e.body',
  },
  {
    icon: 'network',
    titolo: 'landing.guarantees.relays.title',
    corpo: 'landing.guarantees.relays.body',
  },
  {
    icon: 'eyeOff',
    titolo: 'landing.guarantees.noData.title',
    corpo: 'landing.guarantees.noData.body',
  },
  {
    icon: 'key',
    titolo: 'landing.guarantees.key.title',
    corpo: 'landing.guarantees.key.body',
  },
  {
    icon: 'devices',
    titolo: 'landing.guarantees.platforms.title',
    corpo: 'landing.guarantees.platforms.body',
  },
  {
    icon: 'id',
    titolo: 'landing.guarantees.identity.title',
    corpo: 'landing.guarantees.identity.body',
  },
]

const PASSI: Voce[] = [
  { titolo: 'landing.steps.identity.title', corpo: 'landing.steps.identity.body' },
  { titolo: 'landing.steps.find.title', corpo: 'landing.steps.find.body' },
  { titolo: 'landing.steps.write.title', corpo: 'landing.steps.write.body' },
]

const STATO: { nome: TranslationKey; stato: TranslationKey; ok: boolean }[] = [
  {
    nome: 'landing.roadmap.web',
    stato: 'landing.roadmap.status.available',
    ok: true,
  },
  {
    nome: 'landing.roadmap.android',
    stato: 'landing.roadmap.status.incoming',
    ok: false,
  },
  {
    nome: 'landing.roadmap.ios',
    stato: 'landing.roadmap.status.notStarted',
    ok: false,
  },
]

const DOMANDE: { domanda: TranslationKey; risposta: TranslationKey }[] = [
  { domanda: 'landing.faq.q1', risposta: 'landing.faq.a1' },
  { domanda: 'landing.faq.q2', risposta: 'landing.faq.a2' },
  { domanda: 'landing.faq.q3', risposta: 'landing.faq.a3' },
  { domanda: 'landing.faq.q4', risposta: 'landing.faq.a4' },
  { domanda: 'landing.faq.q5', risposta: 'landing.faq.a5' },
  { domanda: 'landing.faq.q6', risposta: 'landing.faq.a6' },
]

export function LandingPage() {
  const { t } = useTranslation()
  return (
    <div className="h-full overflow-y-auto bg-landing-bg dark:bg-amoled-bg text-landing-ink dark:text-gray-100">
      {/* Skip-link: prima tabulazione → salta al contenuto (WCAG 2.4.1) */}
      <a
        href="#contenuto"
        className="sr-only focus:not-sr-only focus:absolute focus:top-3 focus:left-3 focus:z-50
          focus:px-4 focus:py-2 focus:rounded-lg focus:bg-primary focus:text-white"
      >
        {t('landing.skipToContent')}
      </a>

      {/* Prima di tutto il resto: chi non capisce l'inglese deve vedere subito
          che esiste una versione nella sua lingua, non doverla cercare in fondo
          alla pagina. */}
      <LocaleSuggestion />

      {/* Header, tre elementi, non quattro: le donazioni escono da qui su
          schermo stretto (con "Inizia gratis" al posto di "Accedi" non ci
          stavano più in 390px) e vivono nella sezione Sostegno e nel footer. */}
      <header
        className="sticky top-0 z-30 backdrop-blur bg-landing-bg/90 dark:bg-amoled-bg/90 border-b border-landing-line dark:border-amoled-border"
        style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}
      >
        <nav className="max-w-5xl mx-auto px-5 h-16 flex items-center justify-between" aria-label={t('landing.nav.main')}>
          {/* Sotto i 360px il wordmark sparisce: logo (108px) + toggle (44) +
              "Inizia gratis" (~110) + padding lasciavano 0px di distanza fra il
              marchio e il primo controllo, sembravano sovrapposti. Resta il
              simbolo, che è già il marchio. */}
          {/* aria-label sul link, non alt sull'immagine: sotto i 360px il
              wordmark è nascosto, quindi il nome accessibile deve stare sul
              link, altrimenti resterebbe un link senza etichetta. */}
          <Link
            to="/"
            aria-label="Flectos"
            className="flex items-center gap-2 h-11 touch:min-w-11 font-bold text-lg tracking-wide"
          >
            <img src={logoSvg} alt="" aria-hidden="true" className="w-8 h-8 rounded-lg" />
            <span className="hidden min-[360px]:inline">FLECTOS</span>
          </Link>
          <div className="flex items-center gap-2">
            <ThemeToggle className="w-11 h-11 flex items-center justify-center" />
            <DonateButton className={`${BTN_GHOST} hidden sm:inline-flex gap-1.5 h-11 px-4 text-sm`}>
              <Icon name="bolt" className="w-4 h-4" />
              {t('landing.nav.donate')}
            </DonateButton>
            <Link to="/login" className={`${BTN_PRIMARY} h-11 px-4 text-sm`}>
              {t('landing.nav.start')}
            </Link>
          </div>
        </nav>
      </header>

      <main id="contenuto">
        {/* ── Hero ─────────────────────────────────────────────────────────── */}
        <section className="hero-glow relative overflow-hidden">
          <OrbitBackdrop />
          <div className="relative max-w-5xl mx-auto px-5 pt-16 pb-14 flex flex-col-reverse lg:flex-row items-center gap-10 lg:gap-12">
            <div className="flex-1 text-center lg:text-left">
              <h1 className="text-4xl sm:text-5xl lg:text-[62px] font-extrabold tracking-[-0.03em] leading-[1.03] text-landing-ink dark:text-gray-50">
                {t('landing.hero.titleLead')}
                <br />
                <span className="text-primary dark:text-purple-400">{t('landing.hero.titleAccent')}</span>
              </h1>
              <p className="mt-5 text-lg sm:text-xl text-landing-body dark:text-gray-400 leading-relaxed max-w-[36ch] mx-auto lg:mx-0">
                {t('landing.hero.body')}
              </p>
              <div className="mt-8 flex flex-col sm:flex-row gap-3 justify-center lg:justify-start">
                <Link to="/login" className={`${BTN_PRIMARY} px-6 py-3.5`}>
                  {t('landing.nav.start')}
                </Link>
                <a href="#come-iniziare" className={`${BTN_GHOST} px-6 py-3.5`}>
                  {t('landing.hero.howItWorks')}
                </a>
              </div>
              {/* La riga di fiducia sta dove si prende la decisione, non in fondo. */}
              <p className="mt-4 text-[13px] text-landing-body dark:text-gray-400">
                {t('landing.hero.trust')}
              </p>
            </div>
            <PhoneMock />
          </div>
        </section>

        {/* ── Funzioni ─────────────────────────────────────────────────────── */}
        <Reveal id="funzioni" className="border-t border-landing-line dark:border-amoled-border">
          <section className="max-w-5xl mx-auto px-5 py-20" aria-labelledby="funzioni-titolo">
            <SectionHead id="funzioni-titolo" title={t('landing.features.title')} />
            <div className="grid gap-8 sm:grid-cols-3">
              {FUNZIONI.map((f) => (
                <div key={f.titolo}>
                  <Icon name={f.icon} className="w-6 h-6 text-primary dark:text-purple-400" />
                  <h3 className="mt-3 text-lg font-semibold text-landing-ink dark:text-gray-100">{t(f.titolo)}</h3>
                  <p className="mt-2 text-base leading-relaxed text-landing-body dark:text-gray-400">{t(f.corpo)}</p>
                </div>
              ))}
            </div>
          </section>
        </Reveal>

        {/* ── Garanzie ─────────────────────────────────────────────────────── */}
        {/* Griglia bordata di 1px invece di sei schede staccate: con sette
            sezioni in pagina, la densità è quello che tiene la pagina leggibile. */}
        <Reveal className="border-t border-landing-line dark:border-amoled-border">
          <section className="max-w-5xl mx-auto px-5 py-20" aria-labelledby="perche-flectos">
            <SectionHead id="perche-flectos" title={t('landing.why.title')} />
            <div className="grid gap-px bg-landing-line dark:bg-amoled-border border border-landing-line dark:border-amoled-border rounded-2xl overflow-hidden sm:grid-cols-2 lg:grid-cols-3">
              {GARANZIE.map((g) => (
                <article key={g.titolo} className="bg-landing-panel dark:bg-amoled-surface p-6">
                  <Icon name={g.icon} className="w-6 h-6 text-primary dark:text-purple-400" />
                  <h3 className="mt-3 text-base font-semibold text-landing-ink dark:text-gray-100">{t(g.titolo)}</h3>
                  <p className="mt-2 text-base leading-relaxed text-landing-body dark:text-gray-400">{t(g.corpo)}</p>
                </article>
              ))}
            </div>
          </section>
        </Reveal>

        {/* ── Come iniziare, banda scura a piena larghezza ────────────────── */}
        <Reveal id="come-iniziare">
          <section className="relative overflow-hidden bg-[#050505] text-gray-50" aria-labelledby="come-iniziare-titolo">
            <OrbitBackdrop className="opacity-40" />
            <div className="relative max-w-5xl mx-auto px-5 py-20">
              <div className="text-center mb-10">
                <OrbitMark className="w-6 h-6 mx-auto mb-2.5 text-purple-300" />
                <h2 id="come-iniziare-titolo" className="text-2xl sm:text-[26px] font-bold tracking-tight">
                  {t('landing.start.title')}
                </h2>
              </div>
              <ol className="grid gap-8 sm:grid-cols-3">
                {PASSI.map((p, n) => (
                  <li key={p.titolo}>
                    <span
                      className="flex items-center justify-center w-9 h-9 rounded-full font-semibold
                        bg-gradient-to-br from-purple-500 to-purple-400 text-[#050505]"
                      aria-hidden="true"
                    >
                      {n + 1}
                    </span>
                    <h3 className="mt-3.5 text-lg font-semibold">{t(p.titolo)}</h3>
                    <p className="mt-2 text-base leading-relaxed text-gray-500 dark:text-gray-400">{t(p.corpo)}</p>
                  </li>
                ))}
              </ol>
            </div>
          </section>
        </Reveal>

        {/* ── Sotto il cofano ──────────────────────────────────────────────── */}
        {/* Il gergo vive qui: per chi lo cerca è una credenziale, per gli altri
            è una sezione che si può saltare senza perdere il filo. */}
        <Reveal id="sotto-il-cofano" className="border-t border-landing-line dark:border-amoled-border">
          <section className="max-w-5xl mx-auto px-5 py-20" aria-labelledby="cofano-titolo">
            <SectionHead
              id="cofano-titolo"
              title={t('landing.under.title')}
              sub={t('landing.under.sub')}
            />
            <dl className="grid gap-5 max-w-3xl mx-auto">
              <div>
                <dt className="text-xs font-semibold uppercase tracking-[0.12em] text-primary dark:text-purple-400">{t('landing.under.protocol.label')}</dt>
                <dd className="mt-1.5 text-base leading-relaxed text-landing-body dark:text-gray-400">
                  {t('landing.under.protocol.body')}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase tracking-[0.12em] text-primary dark:text-purple-400">{t('landing.under.crypto.label')}</dt>
                {/* I nomi dei NIP sono elementi inline DENTRO la frase: il
                    marcatore `[[...]]` lascia al traduttore decidere dove
                    cadono, invece di congelarli in tre chiavi concatenate. */}
                <dd className="mt-1.5 text-base leading-relaxed text-landing-body dark:text-gray-400">
                  <Trans k="landing.under.crypto.body" code={Code} />
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase tracking-[0.12em] text-primary dark:text-purple-400">{t('landing.under.relays.label')}</dt>
                <dd className="mt-1.5 text-base leading-relaxed text-landing-body dark:text-gray-400">
                  {t('landing.under.relays.body')}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase tracking-[0.12em] text-primary dark:text-purple-400">{t('landing.under.interop.label')}</dt>
                <dd className="mt-1.5 text-base leading-relaxed text-landing-body dark:text-gray-400">
                  <Trans k="landing.under.interop.body" code={Code} />
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase tracking-[0.12em] text-primary dark:text-purple-400">{t('landing.under.code.label')}</dt>
                <dd className="mt-1.5 text-base leading-relaxed text-landing-body dark:text-gray-400">
                  {t('landing.under.code.body')}
                </dd>
              </div>
            </dl>
          </section>
        </Reveal>

        {/* ── Dove passano i messaggi ──────────────────────────────────────── */}
        {/* I relay arrivano da DEFAULT_RELAYS, non da un elenco copiato a mano:
            così la pagina non può raccontare qualcosa di diverso da ciò che il
            client fa davvero. */}
        <Reveal className="border-t border-landing-line dark:border-amoled-border">
          <section className="max-w-5xl mx-auto px-5 py-20" aria-labelledby="relay-titolo">
            <SectionHead
              id="relay-titolo"
              title={t('landing.relays.title')}
              sub={t('landing.relays.sub')}
            />
            <ul className="max-w-3xl mx-auto border border-landing-line dark:border-amoled-border rounded-2xl overflow-hidden">
              {DEFAULT_RELAYS.map((r) => (
                <li
                  key={r}
                  className="flex items-center gap-3 px-4 py-3.5 border-t first:border-t-0 border-landing-line dark:border-amoled-border bg-landing-panel dark:bg-amoled-surface"
                >
                  <code className="font-mono text-sm text-landing-ink dark:text-gray-200">{r}</code>
                  <span className="ml-auto text-[11px] font-semibold uppercase tracking-[0.06em] text-landing-muted dark:text-gray-400">
                    {t('landing.relays.tag')}
                  </span>
                </li>
              ))}
            </ul>
            <p className="mt-6 max-w-3xl mx-auto text-base leading-relaxed text-landing-body dark:text-gray-400">
              <strong className="font-semibold text-landing-ink dark:text-gray-100">{t('landing.relays.operator.lead')}</strong>{' '}
              <Trans k="landing.relays.operator.body" code={Code} />
            </p>
          </section>
        </Reveal>

        {/* ── A che punto siamo ────────────────────────────────────────────── */}
        {/* Stati reali, nessuna data promessa: una tabella onesta invecchia
            meglio di una promessa, e toglie di mezzo la domanda "quando?". */}
        <Reveal className="border-t border-landing-line dark:border-amoled-border">
          <section className="max-w-5xl mx-auto px-5 py-20" aria-labelledby="roadmap-titolo">
            <SectionHead
              id="roadmap-titolo"
              title={t('landing.roadmap.title')}
              sub={t('landing.roadmap.sub')}
            />
            <ul className="max-w-3xl mx-auto border border-landing-line dark:border-amoled-border rounded-2xl overflow-hidden">
              {STATO.map((s) => (
                <li
                  key={s.nome}
                  className="flex items-center gap-3 px-4 py-4 border-t first:border-t-0 border-landing-line dark:border-amoled-border bg-landing-panel dark:bg-amoled-surface"
                >
                  <span className="font-semibold text-landing-ink dark:text-gray-100">{t(s.nome)}</span>
                  <span
                    className={`ml-auto text-[11px] font-semibold uppercase tracking-[0.06em] ${
                      s.ok ? 'text-landing-ok dark:text-green-400' : 'text-landing-muted dark:text-gray-400'
                    }`}
                  >
                    {t(s.stato)}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        </Reveal>

        {/* ── Domande scomode ──────────────────────────────────────────────── */}
        {/* <details> nativo: accessibile da tastiera e da screen reader senza
            una riga di JavaScript. */}
        <Reveal id="domande" className="border-t border-landing-line dark:border-amoled-border">
          <section className="max-w-5xl mx-auto px-5 py-20" aria-labelledby="faq-titolo">
            <SectionHead id="faq-titolo" title={t('landing.faq.title')} />
            <div className="max-w-3xl mx-auto border border-landing-line dark:border-amoled-border rounded-2xl px-5 bg-landing-panel dark:bg-amoled-surface">
              {DOMANDE.map((d) => (
                <details key={d.domanda} className="group border-t first:border-t-0 border-landing-line dark:border-amoled-border">
                  <summary className="flex items-center gap-3 cursor-pointer list-none py-4 text-[17px] font-semibold text-landing-ink dark:text-gray-100">
                    {t(d.domanda)}
                    <span className="ml-auto text-primary dark:text-purple-400 text-xl font-normal group-open:hidden" aria-hidden="true">+</span>
                    <span className="ml-auto hidden text-primary dark:text-purple-400 text-xl font-normal group-open:inline" aria-hidden="true">–</span>
                  </summary>
                  <p className="pb-5 text-base leading-relaxed text-landing-body dark:text-gray-400 max-w-[70ch]">{t(d.risposta)}</p>
                </details>
              ))}
            </div>
          </section>
        </Reveal>

        {/* ── Sostegno ─────────────────────────────────────────────────────── */}
        <Reveal className="border-t border-landing-line dark:border-amoled-border">
          <section className="max-w-5xl mx-auto px-5 py-20" aria-labelledby="sostegno-titolo">
            <div className="max-w-3xl mx-auto text-center rounded-[20px] border border-landing-line dark:border-amoled-border bg-landing-alt dark:bg-amoled-surface px-6 py-10">
              <h2 id="sostegno-titolo" className="text-[22px] font-bold tracking-tight text-landing-ink dark:text-gray-100">
                {t('landing.support.title')}
              </h2>
              <p className="mt-3 mx-auto max-w-[46ch] text-base leading-relaxed text-landing-body dark:text-gray-400">
                {t('landing.support.body')}
              </p>
              <DonateButton className={`${BTN_PRIMARY} mt-6 px-6 py-3.5`}>
                <Icon name="bolt" className="w-4 h-4" />
                {t('landing.support.title')}
              </DonateButton>
            </div>
          </section>
        </Reveal>
      </main>

      {/* Footer */}
      <footer className="border-t border-landing-line dark:border-amoled-border">
        <div className="max-w-5xl mx-auto px-5 py-7 flex flex-col sm:flex-row gap-5 sm:items-center sm:justify-between text-sm text-landing-body dark:text-gray-400">
          <div className="flex items-center gap-2">
            <img src={logoSvg} alt="" aria-hidden="true" className="w-6 h-6 rounded" />
            <span>{t('landing.footer.tagline', { year: new Date().getFullYear() })}</span>
          </div>
          <nav aria-label={t('landing.footer.legalNav')} className="flex flex-wrap items-center gap-x-5 gap-y-1">
            {/* Il selettore sta nel footer insieme ai collegamenti legali: è il
                posto in cui si cercano le impostazioni di una pagina pubblica,
                ed è raggiungibile anche da chi non è autenticato. */}
            <LocaleSwitcher />
            <DonateButton className="py-3 inline-flex items-center gap-1.5 hover:text-primary dark:hover:text-purple-400 transition-colors">
              <Icon name="bolt" className="w-4 h-4" />
              {t('landing.nav.donate')}
            </DonateButton>
            <Link to="/privacy" className="py-3 hover:text-primary dark:hover:text-purple-400 transition-colors">{t('landing.footer.privacy')}</Link>
            <Link to="/terms" className="py-3 hover:text-primary dark:hover:text-purple-400 transition-colors">{t('landing.footer.terms')}</Link>
            {/* Una policy di divulgazione che nessuno trova serve a poco: chi
                cerca security.txt la trova comunque, chi non sa che esista no. */}
            <Link to="/security" className="py-3 hover:text-primary dark:hover:text-purple-400 transition-colors">{t('landing.footer.security')}</Link>
            {/* Il repository è ancora privato: un link qui darebbe 404. Testo
                semplice finché non diventa pubblico (poi torna un <a href>). */}
            <span className="py-3 text-landing-muted dark:text-gray-400" title={t('landing.footer.code.title')}>
              {t('landing.footer.code')}
            </span>
          </nav>
        </div>
      </footer>
    </div>
  )
}
