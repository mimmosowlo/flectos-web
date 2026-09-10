import { Link } from 'react-router-dom'
import { ThemeToggle } from '../ui/ThemeToggle'
import { DonateButton } from '../donate/DonateButton'
import { Icon } from '../ui/Icon'
import logoSvg from '../../assets/logo.svg'

// Landing pubblica servita su "/" per i visitatori non autenticati.
// Obiettivo: spiegare cos'è Flectos a chi arriva da una ricerca/social PRIMA
// di mostrargli lo schermo di login. Gli utenti autenticati non vedono mai
// questa pagina (App.tsx instrada "/" alla chat).
//
// Direzione visiva (restyle): un solo design con due temi — Light "Umano"
// (alone viola caldo) e Dark "Orbitale" (near-black, accento acceso, riprende
// il motivo del logo). Nessun asset/font/script da terze parti: tutto resta
// dentro la CSP (script-src 'self') e non tocca auth/crypto/rete.
//
// NOTA contenuti: copy in bozza (privacy-first, NIP-17/44, no tracking) da
// rivedere. I repo sono privati finché non si avvia la promozione di Flectos;
// questi link daranno 404 fino a quel momento (scelta consapevole).
const REPO_URL = 'https://github.com/mimmosowlo/flectos-web'
// Ultima release dell'app Android (esistono già più release pubblicate).
// /releases/latest reindirizza all'ultima APK quando il repo è pubblico.
const ANDROID_APK_URL = 'https://github.com/mimmosowlo/flectos-android/releases/latest'

// Stili pulsante condivisi (pillole): primario a gradiente, ghost con bordo.
const BTN_PRIMARY =
  'inline-flex items-center justify-center rounded-full font-medium transition ' +
  'bg-gradient-to-br from-primary-light to-purple-500 text-white shadow-lg shadow-primary/30 ' +
  'hover:brightness-110 dark:from-purple-500 dark:to-purple-400 dark:text-amoled-bg dark:shadow-purple-500/20'
const BTN_GHOST =
  'inline-flex items-center justify-center rounded-full font-medium transition ' +
  'border border-[#e6dcf7] bg-white text-gray-800 hover:bg-gray-50 ' +
  'dark:border-amoled-border dark:bg-transparent dark:text-gray-200 dark:hover:bg-amoled-elevated'

type FeatureIcon = 'lock' | 'network' | 'eyeOff' | 'key' | 'devices' | 'id'

function Feature({ icon, title, children }: { icon: FeatureIcon; title: string; children: React.ReactNode }) {
  return (
    <div
      className="rounded-2xl bg-white dark:bg-amoled-surface border border-transparent dark:border-amoled-border
        shadow-[0_12px_30px_-18px_rgba(80,40,140,0.35)] dark:shadow-none p-6 space-y-3"
    >
      <div className="w-11 h-11 rounded-xl flex items-center justify-center bg-[#efe4ff] text-primary dark:bg-purple-500/10 dark:text-purple-300">
        <Icon name={icon} className="w-[22px] h-[22px]" />
      </div>
      <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">{title}</h3>
      <p className="text-sm text-gray-600 dark:text-gray-400 leading-relaxed">{children}</p>
    </div>
  )
}

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <li className="flex gap-4">
      <span
        className="shrink-0 w-9 h-9 rounded-full bg-gradient-to-br from-primary-light to-purple-500
          dark:from-purple-500 dark:to-purple-400 text-white dark:text-amoled-bg font-semibold flex items-center justify-center"
        aria-hidden="true"
      >
        {n}
      </span>
      <div className="space-y-1">
        <h3 className="font-semibold text-gray-900 dark:text-gray-100">{title}</h3>
        <p className="text-sm text-gray-600 dark:text-gray-400 leading-relaxed">{children}</p>
      </div>
    </li>
  )
}

// Mock del prodotto mostrato nell'hero. Contenuti volutamente FINTI (nessun
// npub/contatto/messaggio reale): è un'illustrazione, non dati veri.
function PhoneMock() {
  return (
    <div
      className="w-[230px] shrink-0 rounded-[34px] p-3 bg-[#0c0910] dark:bg-black dark:border dark:border-amoled-border
        shadow-[0_25px_50px_-18px_rgba(30,10,60,0.55)]"
      aria-hidden="true"
    >
      <div className="rounded-[24px] overflow-hidden bg-black">
        <div className="flex items-center gap-2 px-3.5 py-2.5 bg-[#0f0b17] text-white">
          <div className="rounded-full bg-gradient-to-br from-primary-light to-purple-500" style={{ width: 26, height: 26 }} />
          <span className="text-[13px] font-semibold">Anna</span>
          <span className="ml-auto text-[10px] text-emerald-300 flex items-center gap-1">
            <Icon name="lock" className="w-2.5 h-2.5" /> E2E
          </span>
        </div>
        <div className="p-3.5 bg-[#050505] flex flex-col gap-2 min-h-[230px]">
          <div className="max-w-[78%] px-2.5 py-1.5 rounded-2xl rounded-bl-sm bg-[#17131f] text-[#e7e2ef] text-[12px] leading-snug">
            Ci vediamo alle 18?
          </div>
          <div className="max-w-[78%] self-end px-2.5 py-1.5 rounded-2xl rounded-br-sm bg-primary-light text-white text-[12px] leading-snug">
            Perfetto, porto io il caffè
          </div>
          <div className="max-w-[78%] px-2.5 py-1.5 rounded-2xl rounded-bl-sm bg-[#17131f] text-[#e7e2ef] text-[12px] leading-snug">
            Top. Nessuno può leggerci qui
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

// Anelli orbitali del logo come motivo di sfondo dell'hero: tenui in light,
// marcati in dark. Puramente decorativi (aria-hidden).
function OrbitBackdrop() {
  return (
    <svg
      className="pointer-events-none absolute inset-0 w-full h-full opacity-[0.14] dark:opacity-50"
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

export function LandingPage() {
  return (
    <div className="h-full overflow-y-auto bg-[#faf7ff] dark:bg-amoled-bg text-[#241b33] dark:text-gray-100">
      {/* Skip-link: prima tabulazione → salta al contenuto (WCAG 2.4.1) */}
      <a
        href="#contenuto"
        className="sr-only focus:not-sr-only focus:absolute focus:top-3 focus:left-3 focus:z-50
          focus:px-4 focus:py-2 focus:rounded-lg focus:bg-primary focus:text-white"
      >
        Vai al contenuto
      </a>

      {/* Header */}
      <header className="sticky top-0 z-30 backdrop-blur bg-[#faf7ff]/80 dark:bg-amoled-bg/80 border-b border-[#ece4fb] dark:border-amoled-border">
        <nav className="max-w-5xl mx-auto px-5 h-16 flex items-center justify-between" aria-label="Principale">
          <Link to="/" className="flex items-center gap-2 font-bold text-lg tracking-wide">
            <img src={logoSvg} alt="" aria-hidden="true" className="w-8 h-8 rounded-lg" />
            FLECTOS
          </Link>
          <div className="flex items-center gap-2">
            <ThemeToggle />
            <DonateButton className={`${BTN_GHOST} gap-1.5 h-9 px-3 sm:px-4 text-sm whitespace-nowrap`}>
              <Icon name="bolt" className="w-4 h-4" />
              <span className="sr-only sm:not-sr-only">Sostieni</span>
            </DonateButton>
            <Link to="/login" className={`${BTN_PRIMARY} h-9 px-4 text-sm`}>
              Accedi
            </Link>
          </div>
        </nav>
      </header>

      <main id="contenuto">
        {/* Hero */}
        <section className="hero-glow relative overflow-hidden">
          <OrbitBackdrop />
          <div className="relative max-w-5xl mx-auto px-5 pt-16 pb-14 flex flex-col-reverse lg:flex-row items-center gap-10 lg:gap-12">
            <div className="flex-1 text-center lg:text-left">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold uppercase tracking-wide
                bg-white text-primary shadow-sm dark:bg-purple-500/10 dark:text-purple-300 dark:border dark:border-purple-500/25">
                <Icon name="shield" className="w-3.5 h-3.5" />
                Messaggistica cifrata su Nostr
              </span>
              <h1 className="mt-4 text-4xl sm:text-5xl font-extrabold tracking-tight leading-[1.06]">
                Parla libero,{' '}
                <span className="bg-gradient-to-r from-primary-light to-purple-500 dark:from-purple-400 dark:to-purple-300 bg-clip-text text-transparent">
                  resta invisibile
                </span>
              </h1>
              <p className="mt-4 text-lg text-gray-600 dark:text-gray-400 leading-relaxed max-w-xl mx-auto lg:mx-0">
                Flectos cifra le tue conversazioni end-to-end e le distribuisce su una rete
                di relay aperti. Nessun account, nessun numero di telefono, nessuna
                raccolta dati. La chiave resta tua.
              </p>
              <div className="mt-7 flex flex-col sm:flex-row gap-3 justify-center lg:justify-start">
                <Link to="/login" className={`${BTN_PRIMARY} px-6 py-3`}>
                  Inizia ora
                </Link>
                <a href="#come-funziona" className={`${BTN_GHOST} px-6 py-3`}>
                  Come funziona
                </a>
              </div>
            </div>
            <PhoneMock />
          </div>
        </section>

        {/* Value proposition */}
        <section className="max-w-5xl mx-auto px-5 py-14 border-t border-[#ece4fb] dark:border-amoled-border" aria-labelledby="perche-flectos">
          <h2 id="perche-flectos" className="text-2xl font-bold text-center mb-8">Perché Flectos</h2>
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            <Feature icon="lock" title="Cifratura end-to-end">
              Ogni messaggio è cifrato con NIP-17/NIP-44: solo tu e il destinatario potete
              leggerlo. Nemmeno i relay vedono il contenuto o chi parla con chi.
            </Feature>
            <Feature icon="network" title="Nessun server centrale">
              I messaggi viaggiano su relay Nostr indipendenti e ridondanti. Niente azienda
              che può spegnerli, leggerli o venderti.
            </Feature>
            <Feature icon="eyeOff" title="Nessuna raccolta dati">
              Nessun account, nessuna email, nessun numero, nessun tracker. La tua identità
              è una coppia di chiavi che generi sul dispositivo.
            </Feature>
            <Feature icon="key" title="Le chiavi sono tue">
              Accedi con la tua chiave Nostr, un'estensione del browser, un signer remoto
              o la biometria (passkey). La chiave privata non lascia il tuo controllo.
            </Feature>
            <Feature icon="devices" title="Web, Android e presto iOS">
              Usa Flectos dal browser su telefono e desktop, installalo come app (PWA)
              o{' '}
              <a
                href={ANDROID_APK_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="text-primary dark:text-purple-400 underline"
              >
                scarica l'app per Android
              </a>. La versione per iOS è in arrivo.
            </Feature>
            <Feature icon="id" title="Identità portabile">
              La stessa identità Nostr funziona su qualsiasi altro client. Non sei
              prigioniero di Flectos: i tuoi contatti e messaggi ti seguono.
            </Feature>
          </div>
        </section>

        {/* Come funziona */}
        <section className="max-w-2xl mx-auto px-5 py-14 scroll-mt-20" id="come-funziona" aria-labelledby="come-funziona-titolo">
          <h2 id="come-funziona-titolo" className="text-2xl font-bold text-center mb-8">Come funziona</h2>
          <ol className="space-y-6">
            <Step n={1} title="Crea la tua identità">
              Genera una coppia di chiavi in un istante, oppure accedi con una chiave Nostr
              che già possiedi. Salvi la chiave privata e sei dentro.
            </Step>
            <Step n={2} title="Trova chi vuoi contattare">
              Condividi il tuo identificativo pubblico (npub) o cerca quello di un contatto.
              Nessuna rubrica caricata, nessun invito tramite numero.
            </Step>
            <Step n={3} title="Scrivi al sicuro">
              I messaggi vengono cifrati sul tuo dispositivo prima di partire e decifrati
              solo dal destinatario. Anche i metadati sono protetti.
            </Step>
          </ol>
          <div className="text-center mt-10">
            <Link to="/login" className={`${BTN_PRIMARY} px-6 py-3`}>
              Crea la tua identità
            </Link>
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="border-t border-[#ece4fb] dark:border-amoled-border mt-8">
        <div className="max-w-5xl mx-auto px-5 py-10 flex flex-col sm:flex-row gap-6 sm:items-center sm:justify-between text-sm">
          <div className="flex items-center gap-2 text-gray-600 dark:text-gray-400">
            <img src={logoSvg} alt="" aria-hidden="true" className="w-6 h-6 rounded" />
            <span>© {new Date().getFullYear()} Flectos · Messaggistica privata su Nostr</span>
          </div>
          <nav aria-label="Collegamenti legali e progetto" className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <DonateButton className="inline-flex items-center gap-1.5 text-gray-600 dark:text-gray-400 hover:text-primary dark:hover:text-purple-400 transition-colors">
              <Icon name="bolt" className="w-4 h-4" />
              Sostieni
            </DonateButton>
            <Link to="/privacy" className="text-gray-600 dark:text-gray-400 hover:text-primary dark:hover:text-purple-400 transition-colors">
              Privacy
            </Link>
            <Link to="/terms" className="text-gray-600 dark:text-gray-400 hover:text-primary dark:hover:text-purple-400 transition-colors">
              Termini
            </Link>
            {/* Una policy di divulgazione che nessuno trova serve a poco: chi
                cerca security.txt la trova comunque, chi non sa che esista no. */}
            <Link to="/security" className="text-gray-600 dark:text-gray-400 hover:text-primary dark:hover:text-purple-400 transition-colors">
              Sicurezza
            </Link>
            <a
              href={REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="text-gray-600 dark:text-gray-400 hover:text-primary dark:hover:text-purple-400 transition-colors"
            >
              Codice sorgente
            </a>
          </nav>
        </div>
      </footer>
    </div>
  )
}
