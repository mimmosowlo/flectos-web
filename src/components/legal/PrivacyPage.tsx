import { LegalLayout } from './LegalLayout'
import { recapitoDi, TITOLARE } from '../../lib/legal/titolare'
import { Trans } from '../../i18n/Trans'
import { useTranslation } from '../../i18n'
import type { ReactNode } from 'react'

// BOZZA da rivedere. Non è consulenza legale: prima della pubblicazione far
// validare da chi di dovere e inserire un contatto reale per le richieste GDPR.
//
// Struttura richiesta dall'audit 2026-09-07 (F-12): ogni trattamento lato
// operatore enumerato con base giuridica e conservazione. Le durate non sono
// dichiarate a mano: sono quelle che i cron e la cancellazione account fanno
// davvero (functions/lib/cron.ts, functions/lib/account.ts).

// I tratti marcati `[[...]]` di `Trans` diventano un elemento inline. `Trans`
// accetta UN solo componente per i tratti, quindi si usa un componente per
// tipo: in questa pagina i tratti sono grassetto, tranne il contatto in fondo.
function Forte({ children }: { children: ReactNode }) {
  return <strong>{children}</strong>
}

// L'indirizzo è il testo visibile del collegamento: l'href resta codice, il
// testo arriva dal dizionario.
function LinkPrivacy({ children }: { children: ReactNode }) {
  return <a href="mailto:privacy@flectos.com">{children}</a>
}

// Data di ultima revisione: 20 settembre 2026.
//
// Due revisioni vere, non ritocchi. Il 19: la riga di conservazione dell'inbox
// diceva 90 giorni mentre il piano Plus ne concede 365, e una durata sbagliata
// in un'informativa non e' un refuso. Il 20: sono stati aggiunti gli elementi
// dell'art. 13 che mancavano — trasferimenti extra-UE, reclamo al Garante,
// diritti di rettifica/limitazione/opposizione, l'interesse legittimo
// esplicitato, l'assenza di DPO e di decisioni automatizzate.
//
// Aggiornamento 22 dicembre 2026: allineata la descrizione dei trattamenti
// locali (SQLCipher su Android, bozze, rimozione EXIF/GPS e cifratura degli
// allegati), i metadati neutri degli upload blob e i push Android
// (FCM/UnifiedPush) accanto a Web Push. Le dichiarazioni `privacy.limits.*`
// non sono state toccate.
export function PrivacyPage() {
  const { t } = useTranslation()
  return (
    <LegalLayout title={t('legal.privacy.title')} lastUpdated={new Date(2026, 11, 22)}>
      <p>
        <Trans k="privacy.intro" code={Forte} />
      </p>

      <h2>{t('privacy.summary.title')}</h2>
      <ul>
        <li>{t('privacy.summary.noPersonal')}</li>
        <li>{t('privacy.summary.noAccount')}</li>
        <li>{t('privacy.summary.noTracking')}</li>
        <li>{t('privacy.summary.e2e')}</li>
        <li>{t('privacy.summary.paid')}</li>
      </ul>

      <h2>{t('privacy.device.title')}</h2>
      <p>
        <Trans k="privacy.device.body" code={Forte} />
      </p>

      <h2>{t('privacy.relays.title')}</h2>
      <p>
        <Trans k="privacy.relays.lead" code={Forte} />
      </p>
      {/* I relay non vedono il CONTENUTO, ma vedono il resto, e il resto, per
          una app di messaggistica, e' quasi tutto. Dirlo per esteso e' l'unico
          modo di non far credere che "cifrato" voglia dire "invisibile". */}
      <p>
        <Trans k="privacy.relays.metadata" code={Forte} />
      </p>

      <h2>{t('privacy.calls.title')}</h2>
      <p>
        <Trans k="privacy.calls.transport" code={Forte} />
      </p>
      <p>
        <Trans k="privacy.calls.signature" code={Forte} />
      </p>
      <p>{t('privacy.calls.mitigation')}</p>

      <h2>{t('privacy.key.title')}</h2>
      <p>
        <Trans k="privacy.key.unrecoverable" code={Forte} />
      </p>
      <p>
        <Trans k="privacy.key.biometric" code={Forte} />
      </p>

      <h2>{t('privacy.cookies.title')}</h2>
      <p>{t('privacy.cookies.body')}</p>

      <h2>{t('privacy.servers.title')}</h2>
      <p>{t('privacy.servers.intro')}</p>
      <table>
        <thead>
          <tr>
            <th>{t('privacy.table.service')}</th>
            <th>{t('privacy.table.data')}</th>
            <th>{t('privacy.table.retention')}</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>{t('privacy.table.nip05.service')}</td>
            <td>{t('privacy.table.nip05.data')}</td>
            <td>{t('privacy.table.nip05.retention')}</td>
          </tr>
          <tr>
            <td>{t('privacy.table.plans.service')}</td>
            <td>{t('privacy.table.plans.data')}</td>
            <td>{t('privacy.table.plans.retention')}</td>
          </tr>
          <tr>
            <td>{t('privacy.table.blob.service')}</td>
            <td>
              <Trans k="privacy.table.blob.data" code={Forte} />
            </td>
            <td>{t('privacy.table.blob.retention')}</td>
          </tr>
          <tr>
            <td>{t('privacy.table.push.service')}</td>
            <td>{t('privacy.table.push.data')}</td>
            <td>{t('privacy.table.push.retention')}</td>
          </tr>
          <tr>
            <td>{t('privacy.table.inbox.service')}</td>
            <td>
              <Trans k="privacy.table.inbox.data" code={Forte} />
            </td>
            <td>{t('privacy.table.inbox.retention')}</td>
          </tr>
          <tr>
            <td>{t('privacy.table.reminders.service')}</td>
            <td>{t('privacy.table.reminders.data')}</td>
            <td>{t('privacy.table.reminders.retention')}</td>
          </tr>
          <tr>
            <td>{t('privacy.table.abuse.service')}</td>
            <td>{t('privacy.table.abuse.data')}</td>
            <td>{t('privacy.table.abuse.retention')}</td>
          </tr>
        </tbody>
      </table>
      <p>{t('privacy.legalBasis')}</p>
      <p>{t('privacy.serverNoContent')}</p>

      <h2>{t('privacy.processors.title')}</h2>
      <ul>
        <li>
          <Trans k="privacy.processors.cloudflare" code={Forte} />
        </li>
        <li>
          <Trans k="privacy.processors.acinq" code={Forte} />
        </li>
        <li>
          <Trans k="privacy.processors.push" code={Forte} />
        </li>
        <li>
          <Trans k="privacy.processors.relays" code={Forte} />
        </li>
      </ul>

      {/* Art. 13(1)(f). Sta QUI e non in fondo: si legge subito dopo l'elenco
          dei fornitori, che è l'unico punto in cui la domanda «dove finiscono i
          miei dati» si pone davvero. In fondo alla pagina sarebbe una riga che
          non trova più il suo contesto. */}
      <h2>{t('privacy.transfers.title')}</h2>
      <p>
        <Trans k="privacy.transfers.body" code={Forte} />
      </p>

      {/* FL-14, FL-39, FL-55, FL-57, FL-58, FL-71, FL-72, FL-74: i limiti che
          l'utente ha diritto di sapere, raccolti in un posto solo. Ogni voce dice
          cosa NON è protetto, e dove c'è qualcosa che l'utente può fare lo dice:
          una dichiarazione senza un'azione è mezza dichiarazione. Non è una
          pagina di dettagli tecnici — è la parte che serve a decidere cosa
          scrivere e quanto proteggere la chiave. */}
      <h2>{t('privacy.limits.title')}</h2>
      <p>{t('privacy.limits.lead')}</p>
      <ul>
        <li>
          <Trans k="privacy.limits.fs" code={Forte} />
        </li>
        <li>
          <Trans k="privacy.limits.stun" code={Forte} />
        </li>
        <li>
          <Trans k="privacy.limits.notifiche" code={Forte} />
        </li>
        <li>
          <Trans k="privacy.limits.grafo" code={Forte} />
        </li>
        <li>
          <Trans k="privacy.limits.cache" code={Forte} />
        </li>
        <li>
          <Trans k="privacy.limits.push" code={Forte} />
        </li>
        <li>
          <Trans k="privacy.limits.inbox" code={Forte} />
        </li>
        <li>
          <Trans k="privacy.limits.esterni" code={Forte} />
        </li>
        <li>
          <Trans k="privacy.limits.atrest" code={Forte} />
        </li>
        <li>
          <Trans k="privacy.limits.scoperta" code={Forte} />
        </li>
      </ul>

      <h2>{t('privacy.rights.title')}</h2>
      <p>
        <Trans k="privacy.rights.body" code={Forte} />
      </p>
      {/* Rettifica, limitazione e opposizione: l'art. 13(2)(b) li elenca tutti,
          e l'opposizione in particolare è dovuta proprio perché una delle basi
          giuridiche è il legittimo interesse. */}
      <p>
        <Trans k="privacy.rights.others" code={Forte} />
      </p>
      {/* Ha un marcatore ora (il rimando ai Termini), quindi `Trans` e non `t`. */}
      <p>
        <Trans k="privacy.rights.warning" code={Forte} />
      </p>
      {/* Art. 13(2)(d): il reclamo all'autorità di controllo è un elemento
          obbligatorio, non una cortesia. */}
      <p>
        <Trans k="privacy.rights.complaint" code={Forte} />
      </p>
      <p>{t('privacy.noDpoNoAuto')}</p>

      {/* Art. 13 GDPR: l'informativa deve dire CHI tratta i dati e dove
          raggiungerlo. Se `TITOLARE` e' ancora `null` la sezione non si
          disegna — meglio tacere che scrivere un segnaposto — e la build di
          produzione si ferma prima, cosi' la pagina incompleta non esce.
          Vedi `src/lib/legal/titolare.ts`. */}
      {TITOLARE !== null && (
        <>
          <h2>{t('privacy.controller.title')}</h2>
          <p>
            <Trans
              k="privacy.controller.body"
              vars={{ name: TITOLARE.nome, contact: recapitoDi(TITOLARE) }}
              code={Forte}
            />
          </p>
        </>
      )}

      <h2>{t('privacy.contacts.title')}</h2>
      <p>
        <Trans k="privacy.contacts.body" code={LinkPrivacy} />
      </p>

      {/* Clausola di prevalenza linguistica: obbligatoria, non decorativa. */}
      <p>{t('privacy.prevalence')}</p>
    </LegalLayout>
  )
}
