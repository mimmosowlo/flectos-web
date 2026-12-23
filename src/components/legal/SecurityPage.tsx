import { LegalLayout } from './LegalLayout'
import { Trans } from '../../i18n/Trans'
import { useTranslation } from '../../i18n'
import type { ReactNode } from 'react'

// Politica di divulgazione delle vulnerabilità, referenziata da
// /.well-known/security.txt (campo `Policy:`, RFC 9116).
//
// I tempi dichiarati qui sono un impegno PUBBLICO, e sono stati SCELTI (non
// ereditati da una bozza): conferma entro 10 giorni lavorativi, prima
// valutazione entro 30, finestra di divulgazione 90 giorni. Sono più larghi
// dei 5/15 standard del settore per una ragione sola: il progetto lo mantiene
// una persona, e una scadenza mancata su questa pagina vale più di una
// scadenza lenta. Restano "entro" e non "in", e nessun premio è promesso.
//
// Il perimetro include l'app Android anche prima della pubblicazione sugli
// store: l'APK esiste e gira, quindi chi ci trova un difetto è coperto.

// I tratti marcati `[[...]]` di `Trans` sono tutti grassetto.
function Forte({ children }: { children: ReactNode }) {
  return <strong>{children}</strong>
}

// In questa pagina i tratti marcati sono di TRE tipi (grassetto a parte):
// frammento di codice, collegamento al file di policy, collegamento a una
// casella o al sito. `Trans` accetta UN solo componente per i tratti, quindi è
// il TESTO del tratto a decidere come renderlo. I tratti sono nomi di file, di
// caselle e di domini: non cambiano da una lingua all'altra, quindi la scelta è
// stabile. `flectos.com` compare due volte, come indirizzo del client web e
// come dominio dei servizi: resta un collegamento in entrambi i casi, e il
// frammento di codice conserva la forma di dominio.
function CodiceOLink({ children }: { children: ReactNode }) {
  const testo = String(children)
  if (testo === 'security.txt') {
    return <a href="/.well-known/security.txt">{children}</a>
  }
  if (testo === 'security@flectos.com') {
    return <a href="mailto:security@flectos.com">{children}</a>
  }
  if (testo === 'flectos.com') {
    return (
      <a href="https://flectos.com">
        <code>{children}</code>
      </a>
    )
  }
  return <code>{children}</code>
}

export function SecurityPage() {
  const { t } = useTranslation()
  return (
    <LegalLayout title={t('legal.security.title')} lastUpdated={new Date(2026, 11, 22)}>
      <p>
        <Trans k="security.intro.body" code={CodiceOLink} />
      </p>

      <h2>{t('security.report.title')}</h2>
      <p>
        <Trans k="security.report.contact" code={CodiceOLink} />
      </p>
      <p>{t('security.report.details')}</p>

      <h2>{t('security.expect.title')}</h2>
      <ul>
        <li>
          <Trans k="security.expect.ack" code={Forte} />
        </li>
        <li>
          <Trans k="security.expect.triage" code={Forte} />
        </li>
        <li>{t('security.expect.updates')}</li>
        <li>{t('security.expect.credit')}</li>
      </ul>
      <p>
        <Trans k="security.expect.noreward" code={Forte} />
      </p>

      <h2>{t('security.disclosure.title')}</h2>
      <p>
        <Trans k="security.disclosure.window" code={Forte} />
      </p>
      <p>{t('security.disclosure.commits')}</p>

      <h2>{t('security.dont.title')}</h2>
      <ul>
        <li>{t('security.dont.data')}</li>
        <li>{t('security.dont.dos')}</li>
        <li>{t('security.dont.social')}</li>
        <li>{t('security.dont.own')}</li>
      </ul>
      <p>
        <Trans k="security.dont.legalaid" code={Forte} />
      </p>

      <h2>{t('security.scope.title')}</h2>
      <p>
        <Trans k="security.scope.body" code={CodiceOLink} />
      </p>

      <h2>{t('security.out.title')}</h2>
      <ul>
        <li>
          <Trans k="security.out.relays" code={Forte} />
        </li>
        <li>
          <Trans k="security.out.protocol" code={Forte} />
        </li>
        <li>{t('security.out.scanners')}</li>
      </ul>

      {/* Clausola di prevalenza linguistica: obbligatoria, non decorativa. */}
      <p>{t('security.prevalence')}</p>
    </LegalLayout>
  )
}
