import { Link } from 'react-router-dom'
import { ThemeToggle } from '../ui/ThemeToggle'
import { DonateButton } from '../donate/DonateButton'
import logoSvg from '../../assets/logo.svg'

// Landing pubblica servita su "/" per i visitatori non autenticati.
// Obiettivo: spiegare cos'è Flectos a chi arriva da una ricerca/social PRIMA
// di mostrargli lo schermo di login. Gli utenti autenticati non vedono mai
// questa pagina (App.tsx instrada "/" alla chat).
//
// NOTA contenuti: copy in bozza (privacy-first, NIP-17/44, no tracking) da
// rivedere. Il link al repo è un placeholder: sostituire REPO_URL.
// NB: i repo sono privati finché non si avvia la promozione di Flectos; questi
// link daranno 404 fino a quel momento (scelta consapevole).
const REPO_URL = 'https://github.com/mimmosowlo/flectos-web'
// Ultima release dell'app Android (esistono già più release pubblicate).
// /releases/latest reindirizza all'ultima APK quando il repo è pubblico.
const ANDROID_APK_URL = 'https://github.com/mimmosowlo/flectos-android/releases/latest'

function Feature({ icon, title, children }: { icon: string; title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-2xl bg-white dark:bg-amoled-surface border border-gray-200 dark:border-amoled-border p-6 space-y-3">
      <div className="text-3xl" aria-hidden="true">{icon}</div>
      <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">{title}</h3>
      <p className="text-sm text-gray-600 dark:text-gray-400 leading-relaxed">{children}</p>
    </div>
  )
}

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <li className="flex gap-4">
      <span
        className="shrink-0 w-9 h-9 rounded-full bg-primary text-white font-semibold flex items-center justify-center"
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

export function LandingPage() {
  return (
    <div className="h-full overflow-y-auto bg-surface dark:bg-amoled-bg text-gray-900 dark:text-gray-100">
      {/* Skip-link: prima tabulazione → salta al contenuto (WCAG 2.4.1) */}
      <a
        href="#contenuto"
        className="sr-only focus:not-sr-only focus:absolute focus:top-3 focus:left-3 focus:z-50
          focus:px-4 focus:py-2 focus:rounded-lg focus:bg-primary focus:text-white"
      >
        Vai al contenuto
      </a>

      {/* Header */}
      <header className="sticky top-0 z-30 backdrop-blur bg-surface/80 dark:bg-amoled-bg/80 border-b border-gray-200 dark:border-amoled-border">
        <nav className="max-w-5xl mx-auto px-5 h-16 flex items-center justify-between" aria-label="Principale">
          <Link to="/" className="flex items-center gap-2 font-semibold text-lg">
            <img src={logoSvg} alt="" aria-hidden="true" className="w-8 h-8 rounded-lg" />
            FLECTOS
          </Link>
          <div className="flex items-center gap-2">
            <ThemeToggle />
            <DonateButton className="hidden sm:inline-flex px-4 py-2 rounded-xl border border-gray-300 dark:border-amoled-border text-sm font-medium hover:bg-gray-100 dark:hover:bg-amoled-elevated transition-colors">
              ⚡ Sostieni
            </DonateButton>
            <Link
              to="/login"
              className="px-4 py-2 rounded-xl bg-primary text-white text-sm font-medium hover:bg-primary-light transition-colors"
            >
              Accedi
            </Link>
          </div>
        </nav>
      </header>

      <main id="contenuto">
        {/* Hero */}
        <section className="max-w-3xl mx-auto px-5 pt-16 pb-12 text-center space-y-6">
          <p className="inline-block px-3 py-1 rounded-full text-xs font-medium bg-primary/10 text-primary dark:text-purple-300">
            Messaggistica cifrata su Nostr
          </p>
          <h1 className="text-4xl sm:text-5xl font-bold tracking-tight">
            Messaggi privati, <span className="text-primary dark:text-purple-400">senza server centrale</span>
          </h1>
          <p className="text-lg text-gray-600 dark:text-gray-400 leading-relaxed max-w-xl mx-auto">
            Flectos cifra le tue conversazioni end-to-end e le distribuisce su una rete
            di relay aperti. Nessun account, nessun numero di telefono, nessuna
            raccolta dati. La chiave resta tua.
          </p>
          <div className="flex flex-col sm:flex-row gap-3 justify-center pt-2">
            <Link
              to="/login"
              className="px-6 py-3 rounded-xl bg-primary text-white font-medium hover:bg-primary-light transition-colors"
            >
              Inizia ora
            </Link>
            <a
              href="#come-funziona"
              className="px-6 py-3 rounded-xl border border-gray-300 dark:border-amoled-border font-medium hover:bg-gray-100 dark:hover:bg-amoled-elevated transition-colors"
            >
              Come funziona
            </a>
          </div>
        </section>

        {/* Value proposition */}
        <section className="max-w-5xl mx-auto px-5 py-12" aria-labelledby="perche-flectos">
          <h2 id="perche-flectos" className="text-2xl font-bold text-center mb-8">Perché Flectos</h2>
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            <Feature icon="🔒" title="Cifratura end-to-end">
              Ogni messaggio è cifrato con NIP-17/NIP-44: solo tu e il destinatario potete
              leggerlo. Nemmeno i relay vedono il contenuto o chi parla con chi.
            </Feature>
            <Feature icon="🌐" title="Nessun server centrale">
              I messaggi viaggiano su relay Nostr indipendenti e ridondanti. Niente azienda
              che può spegnerli, leggerli o venderti.
            </Feature>
            <Feature icon="🕵️" title="Nessuna raccolta dati">
              Nessun account, nessuna email, nessun numero, nessun tracker. La tua identità
              è una coppia di chiavi che generi sul dispositivo.
            </Feature>
            <Feature icon="🔑" title="Le chiavi sono tue">
              Accedi con la tua chiave Nostr, un'estensione del browser, un signer remoto
              o la biometria (passkey). La chiave privata non lascia il tuo controllo.
            </Feature>
            <Feature icon="📱" title="Web, Android e presto iOS">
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
            <Feature icon="🪪" title="Identità portabile">
              La stessa identità Nostr funziona su qualsiasi altro client. Non sei
              prigioniero di Flectos: i tuoi contatti e messaggi ti seguono.
            </Feature>
          </div>
        </section>

        {/* Come funziona */}
        <section className="max-w-2xl mx-auto px-5 py-12 scroll-mt-20" id="come-funziona" aria-labelledby="come-funziona-titolo">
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
            <Link
              to="/login"
              className="px-6 py-3 rounded-xl bg-primary text-white font-medium hover:bg-primary-light transition-colors inline-block"
            >
              Crea la tua identità
            </Link>
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="border-t border-gray-200 dark:border-amoled-border mt-8">
        <div className="max-w-5xl mx-auto px-5 py-10 flex flex-col sm:flex-row gap-6 sm:items-center sm:justify-between text-sm">
          <div className="flex items-center gap-2 text-gray-600 dark:text-gray-400">
            <img src={logoSvg} alt="" aria-hidden="true" className="w-6 h-6 rounded" />
            <span>© {new Date().getFullYear()} Flectos · Messaggistica privata su Nostr</span>
          </div>
          <nav aria-label="Collegamenti legali e progetto" className="flex flex-wrap gap-x-5 gap-y-2">
            <DonateButton className="text-gray-600 dark:text-gray-400 hover:text-primary dark:hover:text-purple-400 transition-colors">
              ⚡ Sostieni
            </DonateButton>
            <Link to="/privacy" className="text-gray-600 dark:text-gray-400 hover:text-primary dark:hover:text-purple-400 transition-colors">
              Privacy
            </Link>
            <Link to="/terms" className="text-gray-600 dark:text-gray-400 hover:text-primary dark:hover:text-purple-400 transition-colors">
              Termini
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
