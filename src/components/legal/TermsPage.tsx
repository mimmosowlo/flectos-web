import { LegalLayout } from './LegalLayout'
import { TITOLARE } from '../../lib/legal/titolare'
import { Trans } from '../../i18n/Trans'
import { useTranslation } from '../../i18n'
import type { ReactNode } from 'react'

// BOZZA da rivedere. Non è consulenza legale: adattare a giurisdizione, licenza
// reale del progetto ed eventuale entità che pubblica il servizio.

// I tratti marcati `[[...]]` di `Trans` sono tutti grassetto in questa pagina.
// Il recapito per il recesso: lo stesso di PrivacyPage, perche' e' la stessa
// casella. Duplicato e non condiviso per due righe, come gia' fa la privacy.
function LinkPrivacy({ children }: { children: ReactNode }) {
  return <a href="mailto:privacy@flectos.com">{children}</a>
}

function Forte({ children }: { children: ReactNode }) {
  return <strong>{children}</strong>
}

// Data di ultima revisione: 19 settembre 2026, non giugno. Questa pagina E'
// stata rivista — tradotta in inglese e integrata con la clausola di
// prevalenza dell'italiano. Una data che resta indietro rispetto al testo dice
// al lettore che sta leggendo qualcosa che non e' cambiato, ed e' falso.
export function TermsPage() {
  const { t } = useTranslation()
  return (
    <LegalLayout title={t('legal.terms.title')} lastUpdated={new Date(2026, 8, 20)}>
      <p>
        <Trans k="terms.intro" code={Forte} />
      </p>

      <h2>{t('terms.what.title')}</h2>
      <p>{t('terms.what.body')}</p>

      <h2>{t('terms.key.title')}</h2>
      <ul>
        <li>{t('terms.key.soleAccess')}</li>
        <li>
          <Trans k="terms.key.lost" code={Forte} />
        </li>
        <li>{t('terms.key.compromised')}</li>
      </ul>

      <h2>{t('terms.acceptable.title')}</h2>
      <p>{t('terms.acceptable.body')}</p>

      <h2>{t('terms.relays.title')}</h2>
      <p>{t('terms.relays.body')}</p>

      <h2>{t('terms.warranty.title')}</h2>
      <p>{t('terms.warranty.body')}</p>

      <h2>{t('terms.license.title')}</h2>
      <p>
        <Trans k="terms.license.body" code={Forte} />
      </p>

      {/* Il recesso sta PRIMA di legge applicabile e modifiche: è l'unica
          sezione di questa pagina che descrive una cosa che l'utente fa (una
          spunta, prima di pagare), non una condizione che subisce. */}
      <h2>{t('terms.withdrawal.title')}</h2>
      <p>
        <Trans k="terms.withdrawal.body" code={Forte} />
      </p>
      <p>
        <Trans k="terms.withdrawal.how" code={LinkPrivacy} />
      </p>

      {/* Legge applicabile e foro: stessa regola del titolare nella privacy.
          Assenti finche' `TITOLARE` e' `null`, e la produzione non parte. */}
      {TITOLARE !== null && (
        <>
          <h2>{t('terms.law.title')}</h2>
          <p>{t('terms.law.body', { court: TITOLARE.foro })}</p>
        </>
      )}

      <h2>{t('terms.changes.title')}</h2>
      <p>{t('terms.changes.body')}</p>

      {/* Clausola di prevalenza linguistica: obbligatoria, non decorativa. */}
      <p>{t('terms.prevalence')}</p>
    </LegalLayout>
  )
}
